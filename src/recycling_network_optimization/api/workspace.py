"""Workspace: the folder that holds the user's cases and runs.

<workspace>/cases/<name>/   one case in canonical form
<workspace>/runs/<run_id>/  one batch: run.json, scenario x p folders, summary
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd
import yaml

from .. import __version__
from ..examples import example_path
from ..io import (
    COLUMNS, CONFIG_OPTIONAL_DEFAULTS, CONFIG_REQUIRED, OPTIONAL_TABLES, REQUIRED_TABLES, Case, CaseError, _typed, load_case,
)
from ..model import SolverOptions
from ..runner import resolve_scenarios, run_batch

NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
RUN_FILES = {"solution.json", "open_sites.csv", "assignment.csv", "costs.csv", "solver.log", "run_meta.json"}


class WorkspaceError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def check_name(name: str, what: str = "name") -> str:
    if not NAME.match(name or ""):
        raise WorkspaceError(f"invalid {what} '{name}': use letters, digits, '-' and '_' (max 64)", 400)
    return name


ID_PREFIX = {"nodes": ("node_id", "N"), "sites": ("site_id", "S"), "ports": ("port_id", "P"),
             "sea_legs": ("leg_id", "L"), "sizes": ("size_id", "Z")}


def fill_ids(table: str, df: pd.DataFrame) -> pd.DataFrame:
    """Give rows without an id a prefix plus a zero-padded number (first free one)."""
    if table not in ID_PREFIX:
        return df
    col, prefix = ID_PREFIX[table]
    df = df.copy()
    if col not in df.columns:
        df.insert(0, col, "")
    ids = df[col].astype(object).where(df[col].notna(), "").astype(str).str.strip()
    used = set(ids[ids != ""])
    width = max(2, len(str(len(df))))
    n = 0
    for k in df.index[ids == ""]:
        while True:
            n += 1
            new = f"{prefix}{n:0{width}d}"
            if new not in used:
                break
        ids[k] = new
        used.add(new)
    df[col] = ids
    return df


def records(df: pd.DataFrame | None) -> list[dict] | None:
    if df is None:
        return None
    return df.astype(object).where(df.notna(), None).to_dict(orient="records")


class Workspace:
    def __init__(self, root: str | Path):
        self.root = Path(root).expanduser().resolve()
        self.cases_dir = self.root / "cases"
        self.runs_dir = self.root / "runs"
        self.cases_dir.mkdir(parents=True, exist_ok=True)
        self.runs_dir.mkdir(parents=True, exist_ok=True)
        self.runs = RunManager(self)

    # ------------------------------------------------------------------ cases
    def case_dir(self, name: str, must_exist: bool = True) -> Path:
        d = self.cases_dir / check_name(name, "case name")
        if must_exist and not (d / "config.yaml").exists():
            raise WorkspaceError(f"case '{name}' not found", 404)
        return d

    def list_cases(self) -> list[dict]:
        out = []
        for d in sorted(self.cases_dir.iterdir()):
            if (d / "config.yaml").exists() and NAME.match(d.name):
                out.append({"name": d.name, "modified": dt.datetime.fromtimestamp(
                    max(p.stat().st_mtime for p in d.iterdir())).isoformat(timespec="seconds")})
        return out

    def create_case(self, name: str, example: str | None = None) -> Path:
        d = self.case_dir(name, must_exist=False)
        if d.exists():
            raise WorkspaceError(f"case '{name}' already exists", 409)
        if example:
            try:
                src = example_path(example)
            except KeyError as exc:
                raise WorkspaceError(str(exc), 404) from None
            shutil.copytree(src, d)
            return d
        d.mkdir(parents=True)
        cfg = {k: None for k in CONFIG_REQUIRED}
        cfg.update({k: v for k, v in CONFIG_OPTIONAL_DEFAULTS.items() if k not in ("notes",)})
        cfg["case"] = name
        self._write_config(d, cfg)
        for t in REQUIRED_TABLES:
            pd.DataFrame(columns=COLUMNS[t]).to_csv(d / f"{t}.csv", index=False, lineterminator="\n")
        return d

    def unchanged_copy(self, example: str) -> str | None:
        """Name of a case whose files are byte for byte those of the example, or None."""
        try:
            src = example_path(example)
        except KeyError as exc:
            raise WorkspaceError(str(exc), 404) from None
        files = sorted(p.name for p in src.iterdir() if p.is_file())
        for c in self.list_cases():
            d = self.cases_dir / c["name"]
            if sorted(p.name for p in d.iterdir() if p.is_file()) == files and \
                    all((d / f).read_bytes() == (src / f).read_bytes() for f in files):
                return c["name"]
        return None

    def load(self, name: str) -> Case:
        return load_case(self.case_dir(name))

    def case_json(self, name: str) -> dict:
        case = self.load(name)
        return {
            "name": name, "config": case.config,
            "tables": {t: records(getattr(case, t)) for t in REQUIRED_TABLES + OPTIONAL_TABLES},
            "routes": case.routes,
        }

    @staticmethod
    def _write_config(folder: Path, cfg: dict) -> None:
        with open(folder / "config.yaml", "w", encoding="utf-8") as f:
            yaml.safe_dump(cfg, f, allow_unicode=True, sort_keys=False)

    def save_config(self, name: str, cfg: dict) -> None:
        self._write_config(self.case_dir(name), cfg)

    def table_file(self, name: str, table: str) -> Path:
        if table not in COLUMNS:
            raise WorkspaceError(f"unknown table '{table}'", 404)
        d = self.case_dir(name)
        if table == "price_index":
            cfg = yaml.safe_load((d / "config.yaml").read_text(encoding="utf-8")) or {}
            return d / (cfg.get("price_index_file") or "price_index.csv")
        return d / f"{table}.csv"

    def save_table(self, name: str, table: str, df: pd.DataFrame | None) -> None:
        """Write a table in canonical form; ``None`` removes an optional table."""
        path = self.table_file(name, table)
        if df is None:
            if table in REQUIRED_TABLES:
                raise WorkspaceError(f"table '{table}' is required", 400)
            if path.exists():
                path.unlink()
            return
        missing = [c for c in COLUMNS[table] if c not in df.columns]
        if missing:
            raise WorkspaceError(f"{table}: missing columns {missing}", 422)
        as_text = df.astype(object).where(df.notna(), "").astype(str)
        as_text.attrs["decimal"] = "."
        try:
            _typed(table, as_text)                   # numeric columns must parse before anything is written
        except CaseError as exc:
            raise WorkspaceError(str(exc), 422) from None
        df.to_csv(path, index=False, lineterminator="\n")

    def save_scenario_file(self, name: str, filename: str, df: pd.DataFrame) -> str:
        stem = check_name(Path(filename).stem, "file name")
        d = self.case_dir(name) / "scenarios"
        d.mkdir(exist_ok=True)
        df.to_csv(d / f"{stem}.csv", index=False, lineterminator="\n")
        return f"{stem}.csv"

    # ------------------------------------------------------------------ runs
    def run_dir(self, run_id: str) -> Path:
        d = self.runs_dir / check_name(run_id, "run id")
        if not (d / "run.json").exists():
            raise WorkspaceError(f"run '{run_id}' not found", 404)
        return d

    def list_runs(self) -> list[dict]:
        out = []
        for d in sorted(self.runs_dir.iterdir(), reverse=True):
            f = d / "run.json"
            if f.exists():
                out.append(json.loads(f.read_text(encoding="utf-8")))
        return out

    def run_json(self, run_id: str) -> dict:
        d = self.run_dir(run_id)
        meta = json.loads((d / "run.json").read_text(encoding="utf-8"))
        summary = None
        if meta.get("summary"):
            summary = records(pd.read_csv(d / meta["summary"], keep_default_na=True))
        return {**meta, "rows": summary}

    def run_file(self, run_id: str, folder: str, filename: str) -> Path:
        d = self.run_dir(run_id)
        if filename not in RUN_FILES:
            raise WorkspaceError(f"unknown file '{filename}'", 404)
        sub = d / folder
        if sub.parent != d or not sub.is_dir() or folder.startswith("."):
            raise WorkspaceError(f"unknown folder '{folder}'", 404)
        path = sub / filename
        if not path.exists():
            raise WorkspaceError(f"{folder}/{filename} not found", 404)
        return path


@dataclass
class Run:
    id: str
    case: str
    params: dict
    status: str = "queued"
    events: list[dict] = field(default_factory=list)
    error: str = ""
    cancel: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None

    def meta(self, summary: str | None = None) -> dict:
        return {"id": self.id, "case": self.case, "params": self.params, "status": self.status,
                "error": self.error, "summary": summary,
                "solved": sum(1 for e in self.events if e["type"] == "solve_done"), "version": __version__}


class RunManager:
    """One run at a time, in a background thread; events kept in memory for SSE."""

    TERMINAL = {"done", "cancelled", "error"}

    def __init__(self, ws: Workspace):
        self.ws = ws
        self.runs: dict[str, Run] = {}
        self.lock = threading.Lock()

    def active(self) -> Run | None:
        return next((r for r in self.runs.values() if r.status in ("queued", "running")), None)

    def start(self, case_name: str, scenarios="base", ps=None, budget="config",
              time_limit: float = 600.0, second_best: bool = False) -> Run:
        case = self.ws.load(case_name)              # fails early if the case cannot be read
        resolve_scenarios(scenarios, case)          # and if a scenario is unknown
        with self.lock:
            if self.active():
                raise WorkspaceError("another run is in progress", 409)
            run_id = dt.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
            params = {"scenarios": scenarios, "p": ps, "budget": budget, "time_limit": time_limit, "second_best": second_best}
            run = Run(id=run_id, case=case_name, params=params)
            self.runs[run_id] = run
        out = self.ws.runs_dir / run_id
        out.mkdir(parents=True)
        self._write_meta(run)

        def work() -> None:
            run.status = "running"
            self._write_meta(run)
            try:
                batch = run_batch(case, scenarios, ps, budget, SolverOptions(time_limit=time_limit, second_best=second_best), out,
                                  run.events.append, run.cancel)
                run.status = "cancelled" if batch.cancelled else "done"
                self._write_meta(run, batch.summary.name if batch.summary else None)
            except Exception as exc:   # reported to the client, never raised in the thread
                run.status, run.error = "error", f"{type(exc).__name__}: {exc}"
                run.events.append({"type": "error", "message": run.error})
                self._write_meta(run)

        run.thread = threading.Thread(target=work, name=f"run-{run_id}", daemon=True)
        run.thread.start()
        return run

    def _write_meta(self, run: Run, summary: str | None = None) -> None:
        path = self.ws.runs_dir / run.id / "run.json"
        old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        meta = run.meta(summary or old.get("summary"))
        meta["created"] = old.get("created") or dt.datetime.now().isoformat(timespec="seconds")
        tmp = path.with_suffix(".json.tmp")      # write then replace: readers never see a half-written file
        tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
        for attempt in range(20):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:              # Windows: a reader has the file open
                time.sleep(0.01 * (attempt + 1))

    def get(self, run_id: str) -> Run:
        check_name(run_id, "run id")
        run = self.runs.get(run_id)
        if run is None:
            raise WorkspaceError(f"run '{run_id}' is not active in this session", 404)
        return run
