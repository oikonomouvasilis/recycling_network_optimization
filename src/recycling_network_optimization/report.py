"""Output of runs: one folder per scenario and p, and a summary table.

<out>/<date>_<scenario>_p<p>/
    solution.json    status, cause, objective, costs, open sites, assignment
    open_sites.csv   site, size, inflow, fill, fixed cost, investment
    assignment.csv   node, site, demand, distance, sea, cost terms
    costs.csv        fixed, tolls and fares, fuel and CO2, total
    solver.log       HiGHS log
    run_meta.json    code and solver versions, input hashes, options, time, gap

Existing folders are never overwritten: a suffix _2, _3, ... is added.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import io as _io
import json
import platform
import sys
from dataclasses import asdict
from pathlib import Path

import highspy
import pandas as pd

from . import __version__
from .io import OPTIONAL_TABLES, REQUIRED_TABLES, Case
from .model import Result, SolverOptions

SUMMARY_COLUMNS = [
    "scenario", "description", "p", "status", "cause", "total_eur", "fixed_eur", "tolls_fares_eur",
    "fuel_co2_eur", "investment_eur", "budget_eur", "open_sites", "stability", "same_layout",
    "changed_assignments", "gap", "seconds", "verified", "lp_bound_eur", "lp_gap", "dual_bound_eur",
    "second_total_eur", "second_diff_pct", "second_open_sites", "folder",
]


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# Reproducibility: every run folder records the SHA256 of its inputs, so a result can be traced to the
# exact data it was solved with (run_meta.json "inputs_sha256" and "source_files_sha256").
def input_hashes(case: Case) -> dict:
    """SHA256 of every input. Files of the case folder when unchanged; else the
    canonical CSV of each table (e.g. after a scenario)."""
    files: dict[str, str] = {}
    for name in REQUIRED_TABLES + OPTIONAL_TABLES:
        df = getattr(case, name)
        if df is None:
            continue
        buf = _io.StringIO()
        df.to_csv(buf, index=False, lineterminator="\n")
        files[f"{name}.csv"] = _sha(buf.getvalue().encode("utf-8"))
    cfg = json.dumps(case.config, sort_keys=True, default=str, ensure_ascii=False)
    files["config"] = _sha(cfg.encode("utf-8"))
    combined = _sha("".join(f"{k}:{v}\n" for k, v in sorted(files.items())).encode("utf-8"))
    return {"combined": combined, "tables": files}


def source_hashes(folder: Path | None) -> dict:
    """SHA256 of the files of the case folder as they are on disk."""
    if folder is None:
        return {}
    return {p.name: _sha(p.read_bytes()) for p in sorted(Path(folder).iterdir())
            if p.is_file() and p.suffix in (".csv", ".yaml", ".geojson")}


def _unique(path: Path) -> Path:
    if not path.exists():
        return path
    n = 2
    while path.with_name(f"{path.name}_{n}").exists():
        n += 1
    return path.with_name(f"{path.name}_{n}")


def _safe(text: str) -> str:
    return "".join(c if c.isalnum() or c in "-_." else "_" for c in str(text))


def result_dict(result: Result, scenario: str, description: str) -> dict:
    """Everything known about one solve, as written to solution.json."""
    d = {
        "scenario": scenario, "description": description, "p": result.p, "status": result.status,
        "cause": result.cause, "objective_eur": result.objective, "gap": result.gap,
        "seconds": result.seconds, "budget_eur": result.budget, "investment_eur": result.investment,
        "costs": result.costs,
        "verified": result.verified, "checks": result.checks,
        "dual_bound_eur": result.dual_bound, "lp_bound_eur": result.lp_bound, "lp_gap": result.lp_gap,
        "second_best": result.second,
    }
    d["open_sites"] = [] if result.open_sites is None else result.open_sites.to_dict(orient="records")
    d["assignment"] = [] if result.assignment is None else result.assignment.to_dict(orient="records")
    return d


def write_run(result: Result, case: Case, out: str | Path, scenario: str = "BASE", description: str = "",
              options: SolverOptions | None = None, date: str | None = None) -> Path:
    """Write the folder of one run and return its path."""
    date = date or dt.date.today().isoformat()
    folder = _unique(Path(out) / f"{date}_{_safe(scenario)}_p{result.p}")   # never overwrites a folder
    folder.mkdir(parents=True)
    # solution.json is written for every status; the tables only when there is a solution
    with open(folder / "solution.json", "w", encoding="utf-8") as f:
        json.dump(result_dict(result, scenario, description), f, ensure_ascii=False, indent=1, default=float)
    if result.feasible:
        result.open_sites.to_csv(folder / "open_sites.csv", index=False, lineterminator="\n")
        result.assignment.to_csv(folder / "assignment.csv", index=False, lineterminator="\n")
        pd.DataFrame([{"component": k, "eur_per_year": v} for k, v in result.costs.items()]) \
            .to_csv(folder / "costs.csv", index=False, lineterminator="\n")
    if result.log:
        (folder / "solver.log").write_text(result.log, encoding="utf-8")
    # run_meta.json: versions, input hashes and solver options, enough to repeat the solve
    meta = {
        "package": "recycling_network_optimization", "version": __version__,
        "highs": highspy.Highs().version(), "python": sys.version.split()[0], "platform": platform.platform(),
        "case": case.config.get("case"), "case_folder": str(case.path) if case.path else None,
        "scenario": scenario, "description": description, "p": result.p,
        "inputs_sha256": input_hashes(case), "source_files_sha256": source_hashes(case.path),
        "solver_options": asdict(options or SolverOptions()),
        "written_at": dt.datetime.now().isoformat(timespec="seconds"),
        "status": result.status, "seconds": result.seconds, "gap": result.gap,
        "verified": result.verified, "dual_bound_eur": result.dual_bound, "lp_bound_eur": result.lp_bound,
    }
    with open(folder / "run_meta.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1, default=str)
    return folder


def summary_row(result: Result, scenario: str, description: str, folder: Path | None = None) -> dict:
    """One row of the summary table; the stability columns are filled by add_stability at the end."""
    open_ = "" if result.open_sites is None else " ".join(
        f"{s}:{z}" for s, z in zip(result.open_sites["site_id"], result.open_sites["size_id"]))
    c = result.costs
    return {
        "scenario": scenario, "description": description, "p": result.p, "status": result.status,
        "cause": result.cause, "total_eur": c.get("total_eur"), "fixed_eur": c.get("fixed_eur"),
        "tolls_fares_eur": c.get("tolls_fares_eur"), "fuel_co2_eur": c.get("fuel_co2_eur"),
        "investment_eur": result.investment, "budget_eur": result.budget, "open_sites": open_,
        "stability": None, "same_layout": None, "changed_assignments": None,
        "gap": result.gap, "seconds": result.seconds,
        "verified": result.verified, "lp_bound_eur": result.lp_bound, "lp_gap": result.lp_gap,
        "dual_bound_eur": result.dual_bound,
        "second_total_eur": (result.second or {}).get("objective"),
        "second_diff_pct": (result.second or {}).get("diff_pct"),
        "second_open_sites": (result.second or {}).get("open_sites"),
        "folder": folder.name if folder else "",
        # not written: node -> site, for the stability columns
        "_assign": None if result.assignment is None else dict(zip(result.assignment["node_id"],
                                                                   result.assignment["site_id"])),
    }


def add_stability(summary: pd.DataFrame, base: str = "BASE",
                  assigns: dict[tuple[str, int], dict | None] | None = None) -> pd.DataFrame:
    """Solution stability against the base case with the same p.

    ``stability``: share of the base open sites that stay open; ``same_layout``: same sites with the
    same sizes; ``changed_assignments``: nodes served by another site (needs ``assigns``).
    """
    s = summary.copy()
    layout = {(r.scenario, r.p): set(str(r.open_sites).split()) for r in s.itertuples() if r.open_sites}
    stab, same, changed = [], [], []
    for r in s.itertuples():
        b, own = layout.get((base, r.p)), layout.get((r.scenario, r.p))
        if b and own is not None:
            bs, os_ = {x.split(":")[0] for x in b}, {x.split(":")[0] for x in own}
            stab.append(len(bs & os_) / len(bs))
            same.append(b == own)
        else:
            stab.append(None)
            same.append(None)
        a_b = (assigns or {}).get((base, r.p))
        a_o = (assigns or {}).get((r.scenario, r.p))
        changed.append(sum(a_o.get(n) != site for n, site in a_b.items()) if a_b and a_o else None)
    s["stability"] = stab
    s["same_layout"] = same
    s["changed_assignments"] = changed
    return s


def write_summary(rows: list[dict], out: str | Path, date: str | None = None) -> Path:
    """Summary of a batch as CSV and XLSX (same rows); a new name if one exists already."""
    date = date or dt.date.today().isoformat()
    assigns = {(r["scenario"], r["p"]): r.get("_assign") for r in rows}
    df = add_stability(pd.DataFrame(rows, columns=SUMMARY_COLUMNS), assigns=assigns)
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    stem, n = f"{date}_summary", 2
    while (out / f"{stem}.csv").exists() or (out / f"{stem}.xlsx").exists():
        stem, n = f"{date}_summary_{n}", n + 1
    df.to_csv(out / f"{stem}.csv", index=False, lineterminator="\n")
    df.to_excel(out / f"{stem}.xlsx", index=False, sheet_name="summary")
    return out / f"{stem}.csv"
