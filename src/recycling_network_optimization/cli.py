"""Command line: ``rno validate`` and ``rno run``."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import __version__
from .io import CaseError, load_case, validate
from .model import SolverOptions, solve
from .prep import prepare
from .report import summary_row, write_run, write_summary
from .scenarios import BASE, ScenarioError, apply_scenario, describe, scenario_ids


def _scenarios(arg: str, case) -> list[str]:
    if arg == "base":
        return [BASE]
    if arg == "all":
        return [BASE] + scenario_ids(case)
    wanted = [s.strip() for s in arg.split(",") if s.strip()]
    known = {BASE, *scenario_ids(case)}
    unknown = [s for s in wanted if s not in known]
    if unknown:
        raise ScenarioError(f"unknown scenarios: {', '.join(unknown)}")
    return wanted


def _budget(arg: str | None):
    if arg is None:
        return "config"
    if arg.lower() in ("none", "null"):
        return None
    return float(arg)


def cmd_validate(args) -> int:
    case = load_case(args.case)
    rep = validate(case)
    print(rep.to_markdown())
    n_err = len(rep.failed("error"))
    n_warn = len(rep.failed("warning"))
    print(f"\n{'VALID' if rep.ok else 'INVALID'}: {n_err} errors, {n_warn} warnings")
    return 0 if rep.ok else 1


def cmd_run(args) -> int:
    case = load_case(args.case)
    rep = validate(case)
    if not rep.ok:
        print(rep.to_markdown())
        print("\nThe case is not valid; nothing was solved.", file=sys.stderr)
        return 1
    opts = SolverOptions(time_limit=args.time_limit, threads=args.threads, seed=args.seed)
    budget = _budget(args.budget)
    rows = []
    header = f"{'scenario':<10} {'p':>2}  {'status':<11} {'total EUR/yr':>14} {'investment EUR':>15}  open sites"
    print(header)
    print("-" * len(header))
    for sc in _scenarios(args.scenarios, case):
        sc_case = apply_scenario(case, sc)
        desc = describe(case, sc)
        prep = prepare(sc_case)
        ps = args.p if args.p else sc_case.config["p"]
        ps = ps if isinstance(ps, list) else [ps]
        for p in ps:
            r = solve(prep, int(p), budget, opts)
            folder = write_run(r, sc_case, args.out, sc, desc, opts)
            rows.append(summary_row(r, sc, desc, folder))
            total = f"{r.objective:,.0f}" if r.feasible else "—"
            inv = f"{r.investment:,.0f}" if r.investment is not None else "—"
            sites = " ".join(f"{s}:{z}" for s, z in zip(r.open_sites.site_id, r.open_sites.size_id)) \
                if r.feasible else r.cause
            print(f"{sc:<10} {int(p):>2}  {r.status:<11} {total:>14} {inv:>15}  {sites}")
    path = write_summary(rows, args.out)
    print(f"\nSummary: {path}")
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
    r.set_defaults(func=cmd_run)
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except (CaseError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
