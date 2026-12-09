"""Greek case: T4 (feasibility of scenarios), T8 (lower bounds), T9 (budget)."""
import pytest

from recycling_network_optimization.model import INFEASIBLE, OPTIMAL, precheck, solve
from recycling_network_optimization.prep import prepare
from recycling_network_optimization.scenarios import apply_scenario, scenario_ids

LOWER_BOUNDS = {2: 15_371_839, 3: 16_461_398, 4: 17_328_652, 5: 18_134_047}   # document 5.0a


@pytest.fixture(scope="module")
def base(greece):
    pr = prepare(greece)
    return pr, {p: solve(pr, p) for p in (2, 3, 4, 5)}


# ---------------------------------------------------------------- T4
def test_t4_infeasible_combinations(greece):
    found = []
    for sc in scenario_ids(greece):
        pr = prepare(apply_scenario(greece, sc))
        for p in greece.config["p"]:
            if precheck(pr, p):
                found.append((sc, p))
    assert found == [("SC06", 2), ("SC15", 2)]


@pytest.mark.parametrize("sc", ["SC06", "SC15"])
def test_t4_reported_with_cause(greece, sc):
    r = solve(prepare(apply_scenario(greece, sc)), 2)
    assert r.status == INFEASIBLE and r.cause.startswith("capacity (7)")


# ---------------------------------------------------------------- T8
@pytest.mark.parametrize("p", [2, 3, 4, 5])
def test_t8_optimal_above_lower_bound(base, p):
    r = base[1][p]
    assert r.status == OPTIMAL and r.gap == pytest.approx(0.0, abs=1e-12)
    assert r.objective >= LOWER_BOUNDS[p]
    assert r.costs["total_eur"] == pytest.approx(r.objective, rel=1e-9)
    assert len(r.open_sites) == p


# ---------------------------------------------------------------- T9
def test_t9_budget_35m(base):
    pr, _ = base
    r2 = solve(pr, 2, budget=35_000_000)
    assert r2.status == INFEASIBLE and r2.cause.startswith("budget (9)")
    r3 = solve(pr, 3, budget=35_000_000)
    assert r3.status == OPTIMAL and r3.investment <= 35_000_000


def test_t9_null_budget_equals_base(base, greece):
    pr, res = base
    assert greece.config["budget_eur"] is None
    r = solve(pr, 3, budget=None)
    assert r.objective == pytest.approx(res[3].objective, rel=1e-12)
    assert r.open_sites.equals(res[3].open_sites)
