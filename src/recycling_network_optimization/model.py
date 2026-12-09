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

An infeasible combination is a result, not an error: total capacity (7) and
the budget (9) are checked before the solver; if they pass and HiGHS still
finds no solution, single assignment cannot pack the nodes into p facilities.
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

    @property
    def feasible(self) -> bool:
        return self.status in (OPTIMAL, TIME_LIMIT) and self.objective is not None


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


def solve(prep: Prepared, p: int, budget: float | None | str = "config",
          options: SolverOptions | None = None) -> Result:
    """Solve the model for one p. ``budget='config'`` takes ``budget_eur`` of the case."""
    opts = options or SolverOptions()
    B = _budget(prep, budget)
    p = int(p)
    cause = precheck(prep, p, B)
    if cause:
        return Result(p=p, status=INFEASIBLE, cause=cause, budget=B)

    cfg = prep.case.config
    u = float(cfg["utilization"])
    sites, sizes, nodes = prep.site_ids, prep.size_ids, prep.node_ids
    nI, nS = len(sites), len(sizes)
    pairs = prep.pairs
    nP = len(pairs)
    site_pos = {s: k for k, s in enumerate(sites)}
    node_pos = {n: k for k, n in enumerate(nodes)}
    pi = pairs["site_id"].map(site_pos).to_numpy()
    pj = pairs["node_id"].map(node_pos).to_numpy()
    W = prep.demand.to_numpy(dtype=float)
    K = prep.sizes["capacity_t"].to_numpy(dtype=float)
    inv = prep.sizes["investment_eur"].to_numpy(dtype=float)

    # columns: x_is at i*nS + s, then y_k at nI*nS + k
    nx = nI * nS
    cost = np.concatenate([prep.fixed[sizes].to_numpy(dtype=float).ravel(), pairs["CA_eur"].to_numpy(dtype=float)])
    ncol = nx + nP

    rows_lo, rows_hi, starts, index, value = [], [], [], [], []

    def row(lo: float, hi: float, idx, val) -> None:
        starts.append(len(index))
        index.extend(int(i) for i in idx)
        value.extend(float(v) for v in val)
        rows_lo.append(lo)
        rows_hi.append(hi)

    inf = highspy.kHighsInf
    for j in range(len(nodes)):                                         # (2)
        ks = np.nonzero(pj == j)[0]
        row(1.0, 1.0, nx + ks, np.ones(len(ks)))
    for i in range(nI):                                                 # (3)
        row(-inf, 1.0, range(i * nS, (i + 1) * nS), np.ones(nS))
    row(p, p, range(nx), np.ones(nx))                                   # (4)
    for i in range(nI):                                                 # (5)
        ks = np.nonzero(pi == i)[0]
        row(-inf, 0.0, list(nx + ks) + list(range(i * nS, (i + 1) * nS)),
            list(W[pj[ks]]) + list(-u * K))
    for k in range(nP):                                                 # (6)
        i = pi[k]
        row(-inf, 0.0, [nx + k] + list(range(i * nS, (i + 1) * nS)), [1.0] + [-1.0] * nS)
    row(float(W.sum()), inf, range(nx), np.tile(u * K, nI))             # (7)
    if B is not None:                                                   # (9)
        row(-inf, B, range(nx), np.tile(inv, nI))

    h = highspy.Highs()
    log_path = None
    h.setOptionValue("output_flag", bool(opts.log))
    h.setOptionValue("log_to_console", False)
    if opts.log:
        fd, log_path = tempfile.mkstemp(suffix=".log")
        os.close(fd)
        h.setOptionValue("log_file", log_path)
    h.setOptionValue("mip_rel_gap", float(opts.mip_rel_gap))
    h.setOptionValue("mip_abs_gap", 0.0)
    h.setOptionValue("threads", int(opts.threads))
    h.setOptionValue("random_seed", int(opts.seed))
    h.setOptionValue("time_limit", float(opts.time_limit))

    h.addVars(ncol, np.zeros(ncol), np.ones(ncol))
    h.changeColsCost(ncol, np.arange(ncol, dtype=np.int32), cost)
    h.changeColsIntegrality(ncol, np.arange(ncol, dtype=np.int32),
                            np.array([highspy.HighsVarType.kInteger] * ncol))
    h.addRows(len(rows_lo), np.array(rows_lo), np.array(rows_hi), len(index),
              np.array(starts, dtype=np.int32), np.array(index, dtype=np.int32), np.array(value))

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

    MS = highspy.HighsModelStatus
    if status == MS.kInfeasible:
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

    col = np.round(np.array(h.getSolution().col_value)).astype(int)
    x = col[:nx].reshape(nI, nS)
    y = col[nx:]
    asg = pairs.loc[y == 1, ["node_id", "site_id", "W_t", "d_km", "sea", "tolls_fares_eur", "fuel_co2_eur", "CA_eur"]]
    asg = asg.sort_values("node_id").reset_index(drop=True)
    inflow = asg.groupby("site_id")["W_t"].sum()
    rows = []
    for i, s in zip(*np.nonzero(x)):
        sid, zid = sites[i], sizes[s]
        cap = float(K[s])
        rows.append({"site_id": sid, "size_id": zid, "capacity_t": cap,
                     "inflow_t": float(inflow.get(sid, 0.0)), "fill": float(inflow.get(sid, 0.0)) / (u * cap),
                     "fixed_eur": float(prep.fixed.at[sid, zid]), "investment_eur": float(inv[s])})
    open_sites = pd.DataFrame(rows).sort_values("site_id").reset_index(drop=True)
    costs = {
        "fixed_eur": float(open_sites["fixed_eur"].sum()),
        "tolls_fares_eur": float(asg["tolls_fares_eur"].sum()),
        "fuel_co2_eur": float(asg["fuel_co2_eur"].sum()),
    }
    costs["total_eur"] = costs["fixed_eur"] + costs["tolls_fares_eur"] + costs["fuel_co2_eur"]
    return Result(p=p, status=st, objective=float(info.objective_function_value), gap=float(info.mip_gap),
                  seconds=seconds, budget=B, investment=float(open_sites["investment_eur"].sum()),
                  open_sites=open_sites, assignment=asg, costs=costs, log=log)


def solve_all(prep: Prepared, ps=None, budget: float | None | str = "config",
              options: SolverOptions | None = None) -> list[Result]:
    ps = ps if ps is not None else prep.case.config["p"]
    ps = ps if isinstance(ps, (list, tuple)) else [ps]
    return [solve(prep, int(p), budget, options) for p in ps]
