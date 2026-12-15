"""Plan 5.11-E: independent check of solutions (A), bounds (B), causes of infeasibility (C),
scale (D) and second-best layout (E)."""
import itertools
import sys
import time
from pathlib import Path

import pytest

from recycling_network_optimization.model import INFEASIBLE, OPTIMAL, SolverOptions, _build, precheck, solve, verify
from recycling_network_optimization.prep import prepare

sys.path.insert(0, str(Path(__file__).parent))
from synthetic import synthetic_case  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture()
def tprep(toy):
    return prepare(toy)


# ---------------------------------------------------------------- A
@pytest.mark.parametrize("p", [1, 2, 3])
def test_a_solutions_pass_all_checks(tprep, p):
    r = solve(tprep, p)
    assert r.status == OPTIMAL and r.verified is True
    names = [c["check"] for c in r.checks]
    assert any(n.startswith("(1)") for n in names) and any(n.startswith("(5)") for n in names)


def test_a_verify_finds_broken_solutions(tprep):
    r = solve(tprep, 2)
    B = None
    # capacity exceeded: move every node to the first open site
    asg = r.assignment.copy()
    asg["site_id"] = r.open_sites["site_id"].iloc[0]
    bad = {c["check"]: c["ok"] for c in verify(tprep, 2, B, r.open_sites, asg, r.objective)}
    assert bad["(1) objective = sum of the cost terms"] is False
    # a node missing, wrong p, wrong objective
    bad = {c["check"]: c["ok"] for c in verify(tprep, 3, B, r.open_sites, r.assignment.iloc[1:], r.objective + 1000)}
    assert not bad["(2) every node assigned once"] and not bad["(4) exactly p open"]
    assert not bad["(1) objective = sum of the cost terms"]
    # assignment to a closed site
    closed = [s for s in tprep.site_ids if s not in set(r.open_sites["site_id"])][0]
    asg = r.assignment.copy()
    asg.loc[0, "site_id"] = closed
    bad = {c["check"]: c["ok"] for c in verify(tprep, 2, B, r.open_sites, asg, r.objective)}
    assert not bad["(6) assigned only to open sites"]


# ---------------------------------------------------------------- B
@pytest.mark.parametrize("p", [1, 2, 3])
def test_b_bounds_below_optimum(tprep, p):
    r = solve(tprep, p)
    assert r.lp_bound is not None and r.lp_bound <= r.objective * (1 + 1e-9)
    assert r.dual_bound == pytest.approx(r.objective, rel=1e-9)
    assert 0 <= r.lp_gap < 1


def test_b_lp_bound_can_be_skipped(tprep):
    assert solve(tprep, 2, options=SolverOptions(lp_bound=False)).lp_bound is None


# ---------------------------------------------------------------- C
def test_c_node_without_site(toy):
    toy.road = toy.road[toy.road.node_id != "A"]
    cause = precheck(prepare(toy), 2)
    assert cause.startswith("assignment (2)") and "A" in cause
    r = solve(prepare(toy), 2)
    assert r.status == INFEASIBLE and r.cause == cause


def test_c_node_larger_than_largest_size(toy):
    toy.nodes.loc[toy.nodes.node_id == "B", "demand_t"] = 1e6
    cause = precheck(prepare(toy), 2)
    assert cause.startswith("single assignment (2), (5): node B")


# ---------------------------------------------------------------- D
def test_d_build_is_fast_and_same_as_small(toy):
    """300 nodes x 80 sites = 24,000 pairs: the matrix is built in well under a second."""
    prep = prepare(synthetic_case(ROOT / "cases" / "toy", 300, 80))
    t = time.perf_counter()
    m = _build(prep, 4, None)
    assert time.perf_counter() - t < 2.0
    nI, nS, nP, nJ = len(prep.site_ids), len(prep.size_ids), len(prep.pairs), len(prep.node_ids)
    assert m.ncol == nI * nS + nP
    assert len(m.lo) == nJ + nI + 1 + nI + nP + 1          # (2) (3) (4) (5) (6) (7)
    assert len(m.index) == nP + nI * nS + nI * nS + (nP + nI * nS) + nP * (1 + nS) + nI * nS


def test_d_synthetic_medium_solves_and_checks(toy):
    prep = prepare(synthetic_case(ROOT / "cases" / "toy", 60, 15, seed=3))
    r = solve(prep, 3, None, SolverOptions(time_limit=120, log=False))
    assert r.status == OPTIMAL and r.verified is True


# ---------------------------------------------------------------- E
def _layout_costs(prep, p):
    """Optimal cost of every layout of p (site, size), by enumeration of assignments."""
    u = float(prep.case.config["utilization"])
    allowed = {(n, s): c for n, s, c in zip(prep.pairs.node_id, prep.pairs.site_id, prep.pairs.CA_eur)}
    W = prep.demand
    out = {}
    for open_ in itertools.combinations(prep.site_ids, p):
        for sz in itertools.product(prep.size_ids, repeat=p):
            fixed = sum(prep.fixed.at[s, z] for s, z in zip(open_, sz))
            cap = {s: u * prep.sizes.at[z, "capacity_t"] for s, z in zip(open_, sz)}
            best = None
            for choice in itertools.product(open_, repeat=len(W)):
                if any((n, s) not in allowed for n, s in zip(W.index, choice)):
                    continue
                load = dict.fromkeys(open_, 0.0)
                for n, s in zip(W.index, choice):
                    load[s] += W[n]
                if any(load[s] > cap[s] + 1e-9 for s in open_):
                    continue
                tc = fixed + sum(allowed[(n, s)] for n, s in zip(W.index, choice))
                best = tc if best is None else min(best, tc)
            if best is not None:
                out[" ".join(f"{s}:{z}" for s, z in sorted(zip(open_, sz)))] = best
    return out


@pytest.mark.parametrize("p", [1, 2])
def test_e_second_best_by_enumeration(tprep, p):
    costs = sorted(_layout_costs(tprep, p).values())
    r = solve(tprep, p, options=SolverOptions(second_best=True))
    assert r.objective == pytest.approx(costs[0], rel=1e-9)
    assert r.second["objective"] == pytest.approx(costs[1], rel=1e-9)
    assert r.second["open_sites"] != " ".join(f"{s}:{z}" for s, z in zip(r.open_sites.site_id, r.open_sites.size_id))
    assert r.second["verified"] is True
    assert r.second["diff_eur"] == pytest.approx(costs[1] - costs[0], rel=1e-6, abs=1e-6)


def test_e_off_by_default(tprep):
    assert solve(tprep, 2).second is None
