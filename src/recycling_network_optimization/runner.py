"""One batch of solves (scenarios x p), shared by the command line and the API."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from .io import Case
from .model import SolverOptions, solve
from .prep import prepare
from .report import summary_row, write_run, write_summary
from .scenarios import BASE, ScenarioError, apply_scenario, describe, scenario_ids

Event = dict
Listener = Callable[[Event], None]


def resolve_scenarios(spec: str | list[str], case: Case) -> list[str]:
    """``base``, ``all`` or a list / comma-separated string of ids (``BASE`` for the base case)."""
    if isinstance(spec, str):
        if spec == "base":
            return [BASE]
        if spec == "all":
            return [BASE] + scenario_ids(case)
        spec = [s.strip() for s in spec.split(",") if s.strip()]
    known = {BASE, *scenario_ids(case)}
    unknown = [s for s in spec if s not in known]
    if unknown:
        raise ScenarioError(f"unknown scenarios: {', '.join(unknown)}")
    if not spec:
        raise ScenarioError("no scenarios selected")
    return list(spec)


@dataclass
class Batch:
    rows: list[dict] = field(default_factory=list)
    summary: Path | None = None
    cancelled: bool = False


def run_batch(case: Case, scenarios: str | list[str] = "base", ps: list[int] | None = None,
              budget: float | None | str = "config", options: SolverOptions | None = None,
              out: str | Path = "runs", on_event: Listener | None = None,
              cancel: threading.Event | None = None) -> Batch:
    """Solve every scenario for every p, write run folders and a summary.

    Events sent to ``on_event``: ``start`` (total), ``solve_start`` (scenario, p, index),
    ``solve_done`` (index, row), and ``done`` (summary) or ``cancelled``.
    """
    emit = on_event or (lambda e: None)
    opts = options or SolverOptions()
    ids = resolve_scenarios(scenarios, case)
    jobs = []
    for sc in ids:
        sc_case = apply_scenario(case, sc)
        p_list = ps if ps else sc_case.config["p"]
        p_list = p_list if isinstance(p_list, (list, tuple)) else [p_list]
        jobs.append((sc, sc_case, [int(p) for p in p_list]))
    total = sum(len(p) for _, _, p in jobs)
    emit({"type": "start", "total": total, "scenarios": ids})
    batch = Batch()
    k = 0
    for sc, sc_case, p_list in jobs:
        desc = describe(case, sc)
        prep = prepare(sc_case)
        for p in p_list:
            if cancel is not None and cancel.is_set():
                batch.cancelled = True
                break
            k += 1
            emit({"type": "solve_start", "index": k, "total": total, "scenario": sc, "p": p})
            r = solve(prep, p, budget, opts)
            folder = write_run(r, sc_case, out, sc, desc, opts)
            row = summary_row(r, sc, desc, folder)
            batch.rows.append(row)
            emit({"type": "solve_done", "index": k, "total": total, "row": row})
        if batch.cancelled:
            break
    if batch.rows:
        batch.summary = write_summary(batch.rows, out)
    emit({"type": "cancelled" if batch.cancelled else "done",
          "summary": batch.summary.name if batch.summary else None})
    return batch
