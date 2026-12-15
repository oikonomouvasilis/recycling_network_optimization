"""MILP of model formulation v1.2, solved with HiGHS (highspy).

min  sum_is C^f_is x_is + sum_ij C^A_ij y_ij                          (1)
s.t. sum_i y_ij = 1                                   for every node j  (2)
     sum_s x_is <= 1                                  for every site i  (3)
     sum_is x_is = p                                                    (4)
     sum_j W_j y_ij <= u sum_s K_s x_is               for every site i  (5)
     y_ij <= sum_s x_is                               for every pair    (6)
     sum_is u K_s x_is >= sum_j W_j                                     (7)
     x, y binary                                                        (8)
     sum_is I_s x_is <= B   (only when a budget is given)               (9)

y_ij exists only for pairs listed in the road table. I_s is the investment of
size s (sum of its capex components, base-year prices).

An infeasible combination is a result, not an error: total capacity (7), the
budget (9), nodes without an allowed site and nodes larger than the largest
usable size are checked before the solver; if they pass and HiGHS still finds
no solution, single assignment cannot pack the nodes into p facilities.

Every feasible solution is checked again without the solver (``verify``): each
constraint on the rounded solution and the objective against the cost terms.
The LP relaxation and the dual bound of HiGHS are reported, and optionally the
best layout other than the optimal one (``second_best``).
"""

from __future__ import annotations

import itertools
import os
import tempfile
import time
from dataclasses import dataclass, field

import highspy
import numpy as np
import pandas as pd

from .prep import Prepared

OPTIMAL, INFEASIBLE, TIME_LIMIT, ERROR = "optimal", "infeasible", "time_limit", "error"


@dataclass
class SolverOptions:
    time_limit: float = 600.0
    mip_rel_gap: float = 0.0
    threads: int = 1
    seed: int = 0
    log: bool = True
    lp_bound: bool = True        # also solve the LP relaxation (bound for the article, strength of (6)-(7))
    second_best: bool = False    # also solve once more without the optimal layout


@dataclass
class Result:
    p: int
    status: str
    cause: str = ""
    objective: float | None = None
    gap: float | None = None
    seconds: float = 0.0
    budget: float | None = None
    investment: float | None = None
    open_sites: pd.DataFrame | None = None   # site_id, size_id, capacity_t, inflow_t, fill, fixed_eur, investment_eur
    assignment: pd.DataFrame | None = None   # node_id, site_id, W_t, d_km, sea, CA_eur, tolls_fares_eur, fuel_co2_eur
    costs: dict = field(default_factory=dict)
    log: str = ""
    dual_bound: float | None = None          # best bound of HiGHS on the optimum
    lp_bound: float | None = None            # optimum of the LP relaxation (x, y in [0, 1])
    checks: list[dict] = field(default_factory=list)   # check, ok, detail (see verify)
    second: dict | None = None               # best other layout: status, objective, open_sites, diff_eur, diff_pct

    @property
    def feasible(self) -> bool:
        return self.status in (OPTIMAL, TIME_LIMIT) and self.objective is not None

    @property
    def verified(self) -> bool | None:
        return all(c["ok"] for c in self.checks) if self.checks else None

    @property
    def lp_gap(self) -> float | None:
        """(objective - LP bound) / objective: how far the relaxation is from the integer optimum."""
        if self.objective is None or self.lp_bound is None or not self.objective:
            return None
        return (self.objective - self.lp_bound) / abs(self.objective)


def _budget(prep: Prepared, budget: float | None | str) -> float | None:
    if budget == "config":
        budget = prep.case.config.get("budget_eur")
    return None if budget is None else float(budget)


def precheck(prep: Prepared, p: int, budget: float | None = None) -> str:
    """Reason why (p, budget) is infeasible without solving, or '' if none found."""
    u = float(prep.case.config["utilization"])
    W = float(prep.demand.sum())
    sizes = prep.sizes
    n_sites = len(prep.site_ids)
    if p < 1 or p > n_sites:
        return f"p = {p} outside 1..{n_sites} active sites"
    kmax = float(sizes["capacity_t"].max())
    served = set(prep.pairs["node_id"])
    alone = [n for n in prep.node_ids if n not in served]
    if alone:
        return (f"assignment (2): {len(alone)} node(s) without any active candidate site in the road table: "
                f"{', '.join(map(str, alone[:10]))}{' ...' if len(alone) > 10 else ''}")
    big = prep.demand[prep.demand > u * kmax + 1e-9]
    if len(big):
        return (f"single assignment (2), (5): node {big.index[0]} has {float(big.iloc[0]):,.0f} t > u x max K = "
                f"{u * kmax:,.0f} t" + (f" (and {len(big) - 1} more)" if len(big) > 1 else ""))
    if p * u * kmax < W - 1e-9:
        return (f"capacity (7): p x u x max K = {p} x {u:g} x {kmax:,.0f} = {p * u * kmax:,.0f} t "
                f"< total demand {W:,.0f} t")
    if budget is not None:
        best = None
        for combo in itertools.combinations_with_replacement(sizes.index, p):
            cap = u * sum(float(sizes.at[s, "capacity_t"]) for s in combo)
            if cap >= W - 1e-9:
                inv = sum(float(sizes.at[s, "investment_eur"]) for s in combo)
                best = inv if best is None else min(best, inv)
        if best is None or best > budget + 1e-6:
            return (f"budget (9): the cheapest {p} facilities that cover total demand need "
                    f"{best:,.0f} EUR > budget {budget:,.0f} EUR")
    return ""


# --------------------------------------------------------------------------- matrix

@dataclass
class _Milp:
    """The MILP as arrays: columns x_is at i*nS + s, then y_k at nI*nS + k (one per allowed pair)."""
    nI: int
    nS: int
    nx: int
    ncol: int
    cost: np.ndarray
    lo: np.ndarray
    hi: np.ndarray
    starts: np.ndarray
    index: np.ndarray
    value: np.ndarray


def _build(prep: Prepared, p: int, B: float | None) -> _Milp:
    """Rows (2)-(7) and (9) in compressed row form, built with arrays (no loop over pairs)."""
    u = float(prep.case.config["utilization"])
    sites, sizes, nodes = prep.site_ids, prep.size_ids, prep.node_ids
    nI, nS, nJ = len(sites), len(sizes), len(nodes)
    pairs = prep.pairs
    nP = len(pairs)
    pi = pairs["site_id"].map({s: k for k, s in enumerate(sites)}).to_numpy(dtype=np.int64)
    pj = pairs["node_id"].map({n: k for k, n in enumerate(nodes)}).to_numpy(dtype=np.int64)
    W = prep.demand.to_numpy(dtype=float)
    K = prep.sizes["capacity_t"].to_numpy(dtype=float)
    inv = prep.sizes["investment_eur"].to_numpy(dtype=float)
    nx = nI * nS
    ncol = nx + nP
    cost = np.concatenate([prep.fixed[sizes].to_numpy(dtype=float).ravel(), pairs["CA_eur"].to_numpy(dtype=float)])
    inf = highspy.kHighsInf
    xs = np.arange(nx)
    y = nx + np.arange(nP)
    lo, hi, lens, idx, val = [], [], [], [], []

    def block(lo_, hi_, lens_, idx_, val_) -> None:
        # one block = several rows of the same kind: bounds, number of entries per row, column indices, coefficients
        lo.append(np.asarray(lo_, dtype=float))
        hi.append(np.asarray(hi_, dtype=float))
        lens.append(np.asarray(lens_, dtype=np.int64))
        idx.append(np.asarray(idx_, dtype=np.int64))
        val.append(np.asarray(val_, dtype=float))

    order = np.argsort(pj, kind="stable")                                            # (2)
    block(np.ones(nJ), np.ones(nJ), np.bincount(pj, minlength=nJ), y[order], np.ones(nP))
    block(np.full(nI, -inf), np.ones(nI), np.full(nI, nS), xs, np.ones(nx))         # (3)
    block([p], [p], [nx], xs, np.ones(nx))                                           # (4)
    key = np.concatenate([pi, np.repeat(np.arange(nI), nS)])                         # (5)
    order = np.argsort(key, kind="stable")
    block(np.full(nI, -inf), np.zeros(nI), np.bincount(pi, minlength=nI) + nS,
          np.concatenate([y, xs])[order], np.concatenate([W[pj], np.tile(-u * K, nI)])[order])
    cols = np.column_stack([y, pi[:, None] * nS + np.arange(nS)])                    # (6)
    block(np.full(nP, -inf), np.zeros(nP), np.full(nP, 1 + nS), cols.ravel(),
          np.tile(np.r_[1.0, -np.ones(nS)], nP))
    block([float(W.sum())], [inf], [nx], xs, np.tile(u * K, nI))                     # (7)
    if B is not None:                                                                # (9)
        block([-inf], [B], [nx], xs, np.tile(inv, nI))
    lens_all = np.concatenate(lens)
    return _Milp(nI=nI, nS=nS, nx=nx, ncol=ncol, cost=cost, lo=np.concatenate(lo), hi=np.concatenate(hi),
                 starts=np.r_[0, np.cumsum(lens_all)[:-1]].astype(np.int32),
                 index=np.concatenate(idx).astype(np.int32), value=np.concatenate(val))


def _highs(m: _Milp, opts: SolverOptions, integer: bool = True, log_path: str | None = None,
           extra: tuple[float, float, np.ndarray, np.ndarray] | None = None) -> highspy.Highs:
    h = highspy.Highs()
    h.setOptionValue("output_flag", log_path is not None)
    h.setOptionValue("log_to_console", False)
    if log_path:
        h.setOptionValue("log_file", log_path)
    h.setOptionValue("mip_rel_gap", float(opts.mip_rel_gap))
    h.setOptionValue("mip_abs_gap", 0.0)
    h.setOptionValue("threads", int(opts.threads))
    h.setOptionValue("random_seed", int(opts.seed))
    h.setOptionValue("time_limit", float(opts.time_limit))
    h.addVars(m.ncol, np.zeros(m.ncol), np.ones(m.ncol))
    h.changeColsCost(m.ncol, np.arange(m.ncol, dtype=np.int32), m.cost)
    if integer:
        h.changeColsIntegrality(m.ncol, np.arange(m.ncol, dtype=np.int32),
                                np.array([highspy.HighsVarType.kInteger] * m.ncol))
    h.addRows(len(m.lo), m.lo, m.hi, len(m.index), m.starts, m.index, m.value)
    if extra is not None:
        lo, hi, ix, vx = extra
        h.addRow(lo, hi, len(ix), ix.astype(np.int32), vx.astype(float))
    return h


# --------------------------------------------------------------------------- check

def verify(prep: Prepared, p: int, B: float | None, open_sites: pd.DataFrame, assignment: pd.DataFrame,
           objective: float, col: np.ndarray | None = None, tol: float = 1e-6) -> list[dict]:
    """Check a solution again without the solver: integrality, constraints (2)-(9) and the objective.

    Uses only the tables of ``prep`` (not the matrix given to HiGHS), so an error in the matrix shows here.
    """
    u = float(prep.case.config["utilization"])
    out: list[dict] = []

    def add(name: str, ok: bool, detail: str = "") -> None:
        out.append({"check": name, "ok": bool(ok), "detail": detail})

    if col is not None:
        dev = float(np.max(np.abs(col - np.round(col)))) if len(col) else 0.0
        add("(8) binary values", dev <= 1e-6, f"largest distance from 0/1: {dev:.1e}")
    allowed = set(zip(prep.pairs["node_id"], prep.pairs["site_id"]))
    nodes = list(assignment["node_id"])
    missing = sorted(set(prep.node_ids) - set(nodes))
    twice = sorted({n for n in nodes if nodes.count(n) > 1})
    add("(2) every node assigned once", not missing and not twice,
        f"{len(nodes)} of {len(prep.node_ids)} nodes" + (f"; missing {missing[:5]}" if missing else "")
        + (f"; twice {twice[:5]}" if twice else ""))
    bad = [(n, s) for n, s in zip(assignment["node_id"], assignment["site_id"]) if (n, s) not in allowed]
    add("pairs exist in the road table", not bad, f"{len(bad)} not allowed" if bad else "")
    per_site = open_sites["site_id"].value_counts()
    add("(3) at most one size per site", bool((per_site <= 1).all()), f"{int(per_site.max()) if len(per_site) else 0} at most")
    add("(4) exactly p open", len(open_sites) == p, f"{len(open_sites)} open, p = {p}")
    cap = {s: u * float(prep.sizes.at[z, "capacity_t"]) for s, z in zip(open_sites["site_id"], open_sites["size_id"])}
    load = {s: 0.0 for s in cap}
    for n, s in zip(assignment["node_id"], assignment["site_id"]):
        load[s] = load.get(s, 0.0) + float(prep.demand[n])
    over = {s: v - cap.get(s, 0.0) for s, v in load.items() if v > cap.get(s, 0.0) + tol}
    add("(5) inflow within u x K", not over, "; ".join(f"{s}: +{v:,.1f} t" for s, v in over.items()))
    closed = sorted({s for s in assignment["site_id"] if s not in cap})
    add("(6) assigned only to open sites", not closed, ", ".join(closed))
    add("(7) total capacity covers demand", sum(cap.values()) >= float(prep.demand.sum()) - tol,
        f"{sum(cap.values()):,.0f} t for {float(prep.demand.sum()):,.0f} t")
    inv = sum(float(prep.sizes.at[z, "investment_eur"]) for z in open_sites["size_id"])
    if B is not None:
        add("(9) investment within the budget", inv <= B + tol, f"{inv:,.0f} of {B:,.0f}")
    ca = {(n, s): c for n, s, c in zip(prep.pairs["node_id"], prep.pairs["site_id"], prep.pairs["CA_eur"])}
    total = sum(float(prep.fixed.at[s, z]) for s, z in zip(open_sites["site_id"], open_sites["size_id"])) \
        + sum(float(ca.get((n, s), np.nan)) for n, s in zip(assignment["node_id"], assignment["site_id"]))
    rel = abs(total - objective) / max(1.0, abs(total))
    add("(1) objective = sum of the cost terms", rel <= 1e-7,
        f"recomputed {total:,.2f}, solver {objective:,.2f} (relative difference {rel:.1e})")
    return out


# --------------------------------------------------------------------------- solve

def _read(h: highspy.Highs, m: _Milp, prep: Prepared) -> tuple[np.ndarray, pd.DataFrame, pd.DataFrame]:
    """Rounded solution, open sites and assignment of a solved model."""
    u = float(prep.case.config["utilization"])
    sites, sizes = prep.site_ids, prep.size_ids
    K = prep.sizes["capacity_t"].to_numpy(dtype=float)
    inv = prep.sizes["investment_eur"].to_numpy(dtype=float)
    raw = np.array(h.getSolution().col_value)
    col = np.round(raw).astype(int)
    x = col[:m.nx].reshape(m.nI, m.nS)
    y = col[m.nx:]
    asg = prep.pairs.loc[y == 1, ["node_id", "site_id", "W_t", "d_km", "sea", "tolls_fares_eur", "fuel_co2_eur", "CA_eur"]]
    asg = asg.sort_values("node_id").reset_index(drop=True)
    inflow = asg.groupby("site_id")["W_t"].sum()
    rows = []
    for i, s in zip(*np.nonzero(x)):
        sid, zid = sites[i], sizes[s]
        cap = float(K[s])
        rows.append({"site_id": sid, "size_id": zid, "capacity_t": cap,
                     "inflow_t": float(inflow.get(sid, 0.0)), "fill": float(inflow.get(sid, 0.0)) / (u * cap),
                     "fixed_eur": float(prep.fixed.at[sid, zid]), "investment_eur": float(inv[s])})
    cols = ["site_id", "size_id", "capacity_t", "inflow_t", "fill", "fixed_eur", "investment_eur"]
    open_sites = pd.DataFrame(rows, columns=cols).sort_values("site_id").reset_index(drop=True)
    return raw, open_sites, asg


def _layout(open_sites: pd.DataFrame) -> str:
    return " ".join(f"{s}:{z}" for s, z in zip(open_sites["site_id"], open_sites["size_id"]))


def solve(prep: Prepared, p: int, budget: float | None | str = "config",
          options: SolverOptions | None = None) -> Result:
    """Solve the model for one p. ``budget='config'`` takes ``budget_eur`` of the case.

    Steps: (1) checks that need no solver; (2) the matrix of (1)-(9); (3) HiGHS; (4) the status;
    (5) the solution, its cost terms and its independent check; (6) the LP bound; (7) the second-best layout.
    """
    opts = options or SolverOptions()
    B = _budget(prep, budget)
    p = int(p)
    # (1) infeasible without solving: a result with its cause, not an error
    cause = precheck(prep, p, B)
    if cause:
        return Result(p=p, status=INFEASIBLE, cause=cause, budget=B)

    # (2) the model as arrays, (3) solved by HiGHS with its log kept in a temporary file
    m = _build(prep, p, B)
    log_path = None
    if opts.log:
        fd, log_path = tempfile.mkstemp(suffix=".log")
        os.close(fd)
    h = _highs(m, opts, log_path=log_path)
    t0 = time.perf_counter()
    h.run()
    seconds = time.perf_counter() - t0
    status = h.getModelStatus()
    log = ""
    if log_path:
        h.setOptionValue("log_file", "")
        try:
            with open(log_path, encoding="utf-8", errors="replace") as f:
                log = f.read()
        finally:
            os.remove(log_path)

    # (4) what HiGHS found: infeasible, optimal, time limit (with or without a solution) or an error
    MS = highspy.HighsModelStatus
    if status in (MS.kInfeasible, MS.kUnboundedOrInfeasible):
        reason = "single assignment: the nodes cannot be packed into p facilities"
        if B is not None:
            reason += " within the budget (9)"
        return Result(p=p, status=INFEASIBLE, cause=reason, seconds=seconds, budget=B, log=log)
    info = h.getInfo()
    has_solution = info.primal_solution_status == 2  # kSolutionStatusFeasible
    if status == MS.kOptimal:
        st = OPTIMAL
    elif status == MS.kTimeLimit:
        st = TIME_LIMIT
        if not has_solution:
            return Result(p=p, status=TIME_LIMIT, cause="time limit without a feasible solution",
                          seconds=seconds, budget=B, log=log)
    else:
        return Result(p=p, status=ERROR, cause=h.modelStatusToString(status), seconds=seconds, budget=B, log=log)

    # (5) the solution in tables, its cost terms, and the check of every constraint without the solver
    raw, open_sites, asg = _read(h, m, prep)
    objective = float(info.objective_function_value)
    costs = {
        "fixed_eur": float(open_sites["fixed_eur"].sum()),
        "tolls_fares_eur": float(asg["tolls_fares_eur"].sum()),
        "fuel_co2_eur": float(asg["fuel_co2_eur"].sum()),
    }
    costs["total_eur"] = costs["fixed_eur"] + costs["tolls_fares_eur"] + costs["fuel_co2_eur"]
    res = Result(p=p, status=st, objective=objective, gap=float(info.mip_gap),
                 seconds=seconds, budget=B, investment=float(open_sites["investment_eur"].sum()),
                 open_sites=open_sites, assignment=asg, costs=costs, log=log,
                 dual_bound=float(info.mip_dual_bound))
    res.checks = verify(prep, p, B, open_sites, asg, objective, col=raw)

    # (6) LP relaxation: the same matrix with x and y continuous in [0, 1]; a lower bound on the optimum
    if opts.lp_bound:
        lp = _highs(m, opts, integer=False)
        lp.run()
        if lp.getModelStatus() == MS.kOptimal:
            res.lp_bound = float(lp.getInfo().objective_function_value)

    # (7) second-best layout
    if opts.second_best:
        # exclude the optimal layout: its p open (site, size) columns cannot all be 1 again
        x = np.round(raw[:m.nx]).astype(int)
        on = np.nonzero(x)[0]
        h2 = _highs(m, opts, extra=(-highspy.kHighsInf, float(p - 1), on, np.ones(len(on))))
        h2.run()
        s2 = h2.getModelStatus()
        if s2 in (MS.kOptimal, MS.kTimeLimit) and h2.getInfo().primal_solution_status == 2:
            _, os2, asg2 = _read(h2, m, prep)
            ob2 = float(h2.getInfo().objective_function_value)
            res.second = {"status": OPTIMAL if s2 == MS.kOptimal else TIME_LIMIT, "objective": ob2,
                          "open_sites": _layout(os2), "investment": float(os2["investment_eur"].sum()),
                          "diff_eur": ob2 - objective, "diff_pct": 100 * (ob2 - objective) / objective,
                          "gap": float(h2.getInfo().mip_gap),
                          "verified": all(c["ok"] for c in verify(prep, p, B, os2, asg2, ob2))}
        else:
            res.second = {"status": INFEASIBLE, "objective": None, "open_sites": "",
                          "cause": "no other layout is feasible"}
    return res


def solve_all(prep: Prepared, ps=None, budget: float | None | str = "config",
              options: SolverOptions | None = None) -> list[Result]:
    ps = ps if ps is not None else prep.case.config["p"]
    ps = ps if isinstance(ps, (list, tuple)) else [ps]
    return [solve(prep, int(p), budget, options) for p in ps]
