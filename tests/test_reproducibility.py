"""T7: two runs of the Greek base give the same solution and cost."""
import pytest

from recycling_network_optimization.model import solve
from recycling_network_optimization.prep import prepare
from recycling_network_optimization.report import input_hashes


@pytest.mark.parametrize("p", [2, 3, 4, 5])
def test_t7_same_solution_twice(greece, p):
    a = solve(prepare(greece), p)
    b = solve(prepare(greece), p)
    assert a.status == b.status
    assert a.objective == pytest.approx(b.objective, rel=1e-12)
    assert a.open_sites.equals(b.open_sites)
    assert a.assignment.equals(b.assignment)


def test_t7_input_hash_stable(greece):
    assert input_hashes(greece) == input_hashes(greece.copy())
