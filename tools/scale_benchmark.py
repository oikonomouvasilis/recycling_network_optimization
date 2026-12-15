"""Time of building and solving the model on synthetic cases of growing size (plan 5.11-E, item D).

Run from the code folder:  .venv/Scripts/python tools/scale_benchmark.py
"""
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from synthetic import synthetic_case  # noqa: E402

from recycling_network_optimization.model import SolverOptions, _build, solve  # noqa: E402
from recycling_network_optimization.prep import prepare  # noqa: E402

SIZES = [(39, 28), (100, 30), (200, 50), (300, 80), (500, 100)]
limit = float(sys.argv[1]) if len(sys.argv) > 1 else 600
print(f"{'nodes x sites':>14} {'pairs':>7} {'p':>2} {'prep s':>7} {'build s':>8} {'solve s':>8} "
      f"{'status':<10} {'gap':>8} {'LP gap':>7} ok")
for n, m in SIZES:
    case = synthetic_case(ROOT / "cases" / "toy", n, m, demand_per_node_t=250000 / n)
    t = time.perf_counter()
    prep = prepare(case)
    tp = time.perf_counter() - t
    for p in (3, 5):
        t = time.perf_counter()
        _build(prep, p, None)
        tb = time.perf_counter() - t
        r = solve(prep, p, None, SolverOptions(time_limit=limit, log=False))
        print(f"{f'{n} x {m}':>14} {len(prep.pairs):>7} {p:>2} {tp:>7.2f} {tb:>8.3f} {r.seconds:>8.2f} {r.status:<10} "
              f"{(r.gap or 0):>8.1e} {100 * (r.lp_gap or 0):>6.2f}% {r.verified}", flush=True)
