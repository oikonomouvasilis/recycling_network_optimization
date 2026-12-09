"""Model (1)-(9): T5 on the synthetic case, structural checks, infeasibility paths."""
import itertools

import pandas as pd
import pytest

from recycling_network_optimization.model import INFEASIBLE, OPTIMAL, precheck, solve
from recycling_network_optimization.prep import prepare


def brute_force(prep, p, budget=None):
    """Optimum by enumeration of sites, sizes and assignments."""
    u = float(prep.case.config["utilization"])
    allowed = {(n, s): c for n, s, c in zip(prep.pairs.node_id, prep.pairs.site_id, prep.pairs.CA_eur)}
    W = prep.demand
    best = None
    for open_ in itertools.combinations(prep.site_ids, p):
        for sz in itertools.product(prep.size_ids, repeat=p):
            if budget is not None and sum(prep.sizes.at[z, "investment_eur"] for z in sz) > budget:
                continue
            fixed = sum(prep.fixed.at[s, z] for s, z in zip(open_, sz))
            cap = {s: u * prep.sizes.at[z, "capacity_t"] for s, z in zip(open_, sz)}
            for choice in itertools.product(open_, repeat=len(W)):
                if any((n, s) not in allowed for n, s in zip(W.index, choice)):
                    continue
                load = {s: 0.0 for s in open_}
                for n, s in zip(W.index, choice):
                    load[s] += W[n]
                if any(load[s] > cap[s] + 1e-9 for s in open_):
                    continue
                tc = fixed + sum(allowed[(n, s)] for n, s in zip(W.index, choice))
                if best is None or tc < best:
                    best = tc
    return best


@pytest.fixture()
def tprep(toy):
    return prepare(toy)


# ---------------------------------------------------------------- T5
@pytest.mark.parametrize("p", [1, 2, 3])
def test_t5_matches_enumeration(tprep, p):
    r = solve(tprep, p)
    assert r.status == OPTIMAL
    assert r.objective == pytest.approx(brute_force(tprep, p), rel=1e-9)


@pytest.mark.parametrize("p", [1, 2, 3])
def test_t5_budget_matches_enumeration(tprep, p):
    # every distinct investment level of p facilities, and one euro below each
    inv = tprep.sizes["investment_eur"]
    levels = sorted({sum(inv[z] for z in c) for c in itertools.combinations_with_replacement(tprep.size_ids, p)})
    for B in [b + d for b in levels for d in (-1.0, 0.0)]:
        r = solve(tprep, p, budget=B)
        expected = brute_force(tprep, p, budget=B)
        if expected is None:
            assert r.status == INFEASIBLE, B
        else:
            assert r.status == OPTIMAL and r.investment <= B + 1e-6, B
            assert r.objective == pytest.approx(expected, rel=1e-9), B


# ---------------------------------------------------------------- structure
def test_solution_structure(tprep):
    r = solve(tprep, 2)
    u = tprep.case.config["utilization"]
    assert len(r.open_sites) == 2 and r.open_sites.site_id.is_unique
    assert sorted(r.assignment.node_id) == sorted(tprep.node_ids)
    assert set(r.assignment.site_id) <= set(r.open_sites.site_id)
    assert ("A", "S3") not in set(zip(r.assignment.node_id, r.assignment.site_id))
    assert (r.open_sites.inflow_t <= u * r.open_sites.capacity_t + 1e-6).all()
    assert r.open_sites.inflow_t.sum() == pytest.approx(tprep.demand.sum())
    assert r.costs["total_eur"] == pytest.approx(r.objective, rel=1e-9)
    assert r.gap == pytest.approx(0.0, abs=1e-12)
    assert "HiGHS" in r.log


def test_inactive_site_never_opened(toy):
    toy.sites.loc[toy.sites.site_id == "S2", "active"] = 0
    r = solve(prepare(toy), 2)
    assert "S2" not in set(r.open_sites.site_id)


# ---------------------------------------------------------------- infeasibility
def test_capacity_infeasible_without_solver(toy):
    toy.nodes["demand_t"] *= 2
    pr = prepare(toy)
    r = solve(pr, 1)
    assert r.status == INFEASIBLE and r.cause.startswith("capacity (7)") and r.log == ""


def test_packing_infeasible_found_by_solver(toy):
    # total capacity 2 x 8,000 = 16,000 >= 15,000 t, but three nodes of 5,000 t do not fit in two
    toy.sizes = toy.sizes[toy.sizes.size_id == "SMALL"].reset_index(drop=True)
    toy.capex = toy.capex[toy.capex.size_id == "SMALL"].reset_index(drop=True)
    toy.nodes = toy.nodes.iloc[:3].assign(demand_t=5000.0)
    toy.road = toy.road[toy.road.node_id.isin(["A", "B", "C"])].reset_index(drop=True)
    toy.sea_paths = toy.sea_paths.iloc[0:0]
    pr = prepare(toy)
    assert precheck(pr, 2) == ""
    r = solve(pr, 2)
    assert r.status == INFEASIBLE and r.cause.startswith("single assignment")


def test_budget_infeasible_without_solver(tprep):
    r = solve(tprep, 1, budget=1_000_000)
    assert r.status == INFEASIBLE and r.cause.startswith("budget (9)")


def test_p_out_of_range(tprep):
    assert solve(tprep, 4).status == INFEASIBLE
