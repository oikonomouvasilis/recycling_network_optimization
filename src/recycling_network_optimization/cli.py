"""Command line ``rno``: validate, run, routes and ui.

Each command is one function ``cmd_<name>``; ``build_parser`` lists their options and ``main`` runs the
chosen one. The work itself is done by the package modules, the same ones the local application uses.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import __version__
from .io import CaseError, load_case, validate
from .model import SolverOptions
from .runner import run_batch


def _budget(arg: str | None):
    """--budget: not given -> the case's budget_eur; 'none'/'null' -> no budget (9); a number -> that limit."""
    if arg is None:
        return "config"
    if arg.lower() in ("none", "null"):
        return None
    return float(arg)


def cmd_validate(args) -> int:
    """rno validate: read the case, run every check of io.validate and print the report."""
    case = load_case(args.case)
    rep = validate(case)
    print(rep.to_markdown())
    n_err = len(rep.failed("error"))
    n_warn = len(rep.failed("warning"))
    print(f"\n{'VALID' if rep.ok else 'INVALID'}: {n_err} errors, {n_warn} warnings")
    return 0 if rep.ok else 1


def cmd_run(args) -> int:
    """rno run: validate, solve every scenario for every p, write the run folders and the summary."""
    # step 1: read and check the case; nothing is solved when a check fails with an error
    case = load_case(args.case)
    rep = validate(case)
    if not rep.ok:
        print(rep.to_markdown())
        print("\nThe case is not valid; nothing was solved.", file=sys.stderr)
        return 1
    # step 2: solver options (fixed threads and seed make the runs reproducible)
    opts = SolverOptions(time_limit=args.time_limit, threads=args.threads, seed=args.seed, second_best=args.second_best)
    header = f"{'scenario':<10} {'p':>2}  {'status':<11} {'total EUR/yr':>14} {'investment EUR':>15}  open sites"

    # step 3: one line per solve, printed as the runner reports it
    def show(e: dict) -> None:
        if e["type"] == "start":
            print(header)
            print("-" * len(header))
        elif e["type"] == "solve_done":
            r = e["row"]
            total = f"{r['total_eur']:,.0f}" if r["total_eur"] is not None else "-"
            inv = f"{r['investment_eur']:,.0f}" if r["investment_eur"] is not None else "-"
            print(f"{r['scenario']:<10} {r['p']:>2}  {r['status']:<11} {total:>14} {inv:>15}  "
                  f"{r['open_sites'] or r['cause']}"
                  + ("  [CHECK FAILED: see solution.json]" if r.get("verified") is False else ""))
            if r.get("second_total_eur") is not None:
                print(f"{'':<10} {'':>2}  {'2nd best':<11} {r['second_total_eur']:>14,.0f} "
                      f"{'+' + format(r['second_diff_pct'], '.2f') + '%':>15}  {r['second_open_sites']}")

    # step 4: the batch (scenarios x p); each solve writes its folder, the summary is written at the end
    batch = run_batch(case, args.scenarios, args.p, _budget(args.budget), opts, args.out, show)
    print(f"\nSummary: {batch.summary}")
    # step 5: a solution whose independent check failed is reported with its own exit code
    failed = [f"{r['scenario']} p={r['p']}" for r in batch.rows if r.get("verified") is False]
    if failed:
        print(f"The independent check failed for {', '.join(failed)}: see solution.json.", file=sys.stderr)
        return 3
    return 0


def cmd_ui(args) -> int:
    """rno ui: start the local server (127.0.0.1 only) and open the application in the browser."""
    import threading
    import webbrowser

    import uvicorn

    from .api import create_app

    app = create_app(args.workspace)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"Workspace: {app.state.workspace.root}")
    print(f"Open {url}  (Ctrl+C to stop)")
    if not args.no_browser:
        threading.Timer(1.0, webbrowser.open, args=(url,)).start()
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
    return 0


def cmd_routes(args: argparse.Namespace) -> int:
    """rno routes: road geometry of every pair from an OSRM server, for the maps only (not used by the model)."""
    from .routes import PUBLIC_SERVER, fetch_routes

    def show(done: int, total: int, failed: int) -> None:
        if done % 25 == 0 or done == total:
            print(f"{done}/{total} routes{f', {failed} failed' if failed else ''}", flush=True)

    print("Sending the coordinates of nodes, sites and ports to the OSRM server. Route data © OpenStreetMap contributors (ODbL).")
    res = fetch_routes(args.case, server=args.server or PUBLIC_SERVER, pause=args.pause, progress=show)
    print(f"{res['lines']} lines written to {args.case / 'routes.geojson'}"
          + (f"; {res['failed']} routes failed (run again to retry)" if res["failed"] else ""))
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="rno", description="Capacitated location of recycling sorting centres.")
    ap.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = ap.add_subparsers(dest="command", required=True)

    v = sub.add_parser("validate", help="check a case folder")
    v.add_argument("--case", required=True, type=Path)
    v.set_defaults(func=cmd_validate)

    r = sub.add_parser("run", help="solve a case for one or more p and scenarios")
    r.add_argument("--case", required=True, type=Path)
    r.add_argument("--p", type=int, nargs="+", help="numbers of facilities (default: config p)")
    r.add_argument("--scenarios", default="base", help="base | all | comma-separated ids (BASE for the base case)")
    r.add_argument("--budget", help="investment limit in EUR, or 'none' (default: config budget_eur)")
    r.add_argument("--out", type=Path, default=Path("runs"), help="output folder (default: runs)")
    r.add_argument("--time-limit", type=float, default=600.0)
    r.add_argument("--threads", type=int, default=1)
    r.add_argument("--seed", type=int, default=0)
    r.add_argument("--second-best", action="store_true",
                   help="also find the best layout other than the optimal one (one more solve per p)")
    r.set_defaults(func=cmd_run)

    g = sub.add_parser("routes", help="road geometry of the pairs from an OSRM server, for the maps (routes.geojson)")
    g.add_argument("--case", required=True, type=Path)
    g.add_argument("--server", default=None, help="OSRM server (default: the public demo server)")
    g.add_argument("--pause", type=float, default=1.0, help="seconds between requests (public server: at least 1)")
    g.set_defaults(func=cmd_routes)

    u = sub.add_parser("ui", help="start the local application in the browser")
    u.add_argument("--workspace", type=Path, default=Path.home() / "rno-workspace",
                   help="folder for cases and runs (default: ~/rno-workspace)")
    u.add_argument("--port", type=int, default=8765)
    u.add_argument("--no-browser", action="store_true")
    u.set_defaults(func=cmd_ui)
    return ap


def main(argv: list[str] | None = None) -> int:
    """Entry point of ``rno``; errors in the case or the options end with code 2 and a one-line message."""
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except (CaseError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
