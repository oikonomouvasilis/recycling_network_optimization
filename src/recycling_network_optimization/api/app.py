"""HTTP API of the local application (FastAPI). Listens on 127.0.0.1 only (see ``rno ui``).

The browser application (frontend/) calls these endpoints; the work is done by the same package modules as
the command line. Groups of endpoints, in the order of the application's steps:

- cases:     open, create, save config and tables, import files and matrices (steps 1-8)
- checks:    validate a case (every step); previews of the fixed cost (step 4)
- routes:    road geometry for the maps (step 5)
- runs:      plan, start, follow (server-sent events), cancel, and download results (steps 8-9)
"""

from __future__ import annotations

import asyncio
import io
import json
import tempfile
import threading
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import pandas as pd
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .. import __version__
from ..examples import list_examples
from ..io import (
    COLUMNS, OPTIONAL_COLUMNS, CaseError, _typed, read_matrix, read_table, road_from_matrices, sea_paths_from_matrix, validate,
)
from ..prep import prepare, size_costs, size_table
from ..routes import PUBLIC_SERVER, fetch_routes
from ..runner import plan_batch
from ..scenarios import ScenarioError
from .workspace import Workspace, WorkspaceError, fill_ids, records

STATIC = Path(__file__).resolve().parent / "static"
DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]   # Vite dev server
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

PLACEHOLDER = """<!doctype html><html lang="en"><meta charset="utf-8"><title>Recycling network optimization</title>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;line-height:1.5">
<h1>Recycling network optimization</h1><p>The server is running. The user interface is not built in this
installation yet.</p><p>API documentation: <a href="/docs">/docs</a></p></body></html>"""


class NewCase(BaseModel):
    name: str
    example: str | None = None


class OsrmRequest(BaseModel):
    server: str | None = None          # default: the public demo server
    pause: float = Field(1.0, ge=0)    # seconds between requests


def _osrm_view(job: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in job.items() if k != "cancel"}


class TableBody(BaseModel):
    rows: list[dict[str, Any]] | None = Field(description="table rows; null removes an optional table")
    columns: list[str] | None = None


class SizePreview(BaseModel):
    """Unsaved state of the screen; anything left out is taken from the saved case."""
    config: dict[str, Any] | None = None
    sizes: list[dict[str, Any]] | None = None
    capex: list[dict[str, Any]] | None = None
    price_index: list[dict[str, Any]] | None = None


class RunRequest(BaseModel):
    case: str
    scenarios: str | list[str] = "base"
    p: list[int] | None = None
    budget: float | str | None = "config"
    time_limit: float = 600.0
    second_best: bool = False


async def _upload_to_temp(upload: UploadFile, folder: Path) -> Path:
    suffix = Path(upload.filename or "").suffix.lower()
    if suffix not in (".csv", ".txt", ".xlsx", ".xlsm"):
        raise WorkspaceError(f"unsupported file type '{suffix}' (CSV or XLSX)", 415)
    path = folder / f"upload{'.csv' if suffix == '.txt' else suffix}"
    path.write_bytes(await upload.read())
    return path


def create_app(workspace: str | Path) -> FastAPI:
    ws = Workspace(workspace)
    app = FastAPI(title="Recycling network optimization", version=__version__)
    app.state.workspace = ws
    app.add_middleware(CORSMiddleware, allow_origins=DEV_ORIGINS, allow_methods=["*"], allow_headers=["*"])

    @app.middleware("http")
    async def _same_machine_only(request: Request, call_next):
        # Requests that change something must come from a page of this machine. A browser sends the Origin header
        # with every cross-site POST/PUT/DELETE; without this check any web page open in the same browser could post
        # a file to the import endpoints (form posts need no CORS permission). Tools such as curl send no Origin.
        origin = request.headers.get("origin")
        if request.method not in SAFE_METHODS and origin and urlparse(origin).hostname not in LOCAL_HOSTS:
            return JSONResponse({"detail": f"request from another site refused ({origin})"}, status_code=403)
        return await call_next(request)

    @app.exception_handler(WorkspaceError)
    async def _ws_error(_: Request, exc: WorkspaceError):
        return JSONResponse({"detail": str(exc)}, status_code=exc.status)

    @app.exception_handler(CaseError)
    async def _case_error(_: Request, exc: CaseError):
        return JSONResponse({"detail": str(exc)}, status_code=422)

    # ------------------------------------------------------------------ general
    # server state, the bundled examples and the column schema of every table
    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": __version__, "workspace": str(ws.root)}

    @app.get("/api/examples")
    def examples():
        return list_examples()

    @app.get("/api/examples/{example}/copy")
    def example_copy(example: str):
        """A case of the workspace that is still an unchanged copy of the example (to open it instead of copying again)."""
        return {"name": ws.unchanged_copy(example)}

    @app.get("/api/schema")
    def schema():
        return {"tables": COLUMNS}

    # ------------------------------------------------------------------ cases
    # A case is a folder of the workspace. Saving a table writes its CSV only after its numbers parse
    # (Workspace.save_table); imports map the user's columns to the schema first (_mapped).
    @app.get("/api/cases")
    def cases():
        return ws.list_cases()

    @app.post("/api/cases", status_code=201)
    def new_case(body: NewCase):
        ws.create_case(body.name, body.example)
        return ws.case_json(body.name)

    @app.get("/api/cases/{name}")
    def get_case(name: str):
        return ws.case_json(name)

    @app.put("/api/cases/{name}/config")
    def put_config(name: str, cfg: dict[str, Any]):
        ws.save_config(name, cfg)
        return ws.case_json(name)["config"]

    @app.put("/api/cases/{name}/tables/{table}")
    def put_table(name: str, table: str, body: TableBody):
        if body.rows is None:
            ws.save_table(name, table, None)
        else:
            cols = body.columns or (list(body.rows[0]) if body.rows else COLUMNS.get(table, []))
            ws.save_table(name, table, fill_ids(table, pd.DataFrame(body.rows, columns=cols)))
        ws.load(name)   # numeric columns must parse
        return {"table": table, "rows": records(getattr(ws.load(name), table))}

    @app.post("/api/files/preview")
    async def preview_file(file: UploadFile = File(...), sheet: str | None = Form(None)):
        """Columns, sheets and first rows of an uploaded table, for the column-mapping step."""
        with tempfile.TemporaryDirectory() as tmp:
            path = await _upload_to_temp(file, Path(tmp))
            sheets = None
            if path.suffix in (".xlsx", ".xlsm"):
                with pd.ExcelFile(path) as xf:          # closed before the folder is removed (Windows)
                    sheets = xf.sheet_names
            df = read_table(path, sheet=sheet)
        return {"sheets": sheets, "columns": list(df.columns), "decimal": df.attrs.get("decimal", "."),
                "n_rows": len(df), "rows": df.head(20).to_dict(orient="records")}

    def _mapped(table: str, df: pd.DataFrame, mapping: str | None) -> pd.DataFrame:
        """Rename the user's columns to the schema (mapping: JSON {schema column: user column})."""
        if mapping:
            try:
                m = json.loads(mapping)
            except ValueError as exc:
                raise WorkspaceError(f"column mapping: not valid JSON ({exc})", 422) from None
            if not isinstance(m, dict):
                raise WorkspaceError("column mapping: expected {schema column: file column}", 422)
            unknown = [v for v in m.values() if v and v not in df.columns]
            if unknown:
                raise WorkspaceError(f"columns not in the file: {unknown}", 422)
            dec = df.attrs.get("decimal", ".")
            df = pd.DataFrame({k: df[v] for k, v in m.items() if v})
            df.attrs["decimal"] = dec
        df = fill_ids(table, df)
        for col in COLUMNS[table]:
            if col not in df.columns:
                df[col] = ""
        keep = COLUMNS[table] + [c for c in OPTIONAL_COLUMNS.get(table, []) if c in df.columns]
        dec = df.attrs.get("decimal", ".")
        df = df[keep]
        df.attrs["decimal"] = dec
        return _typed(table, df)

    @app.post("/api/cases/{name}/import/{table}")
    async def import_table(name: str, table: str, file: UploadFile = File(...), sheet: str | None = Form(None),
                           mapping: str | None = Form(None)):
        if table not in COLUMNS:
            raise WorkspaceError(f"unknown table '{table}'", 404)
        with tempfile.TemporaryDirectory() as tmp:
            path = await _upload_to_temp(file, Path(tmp))
            df = _mapped(table, read_table(path, sheet=sheet), mapping)
        ws.save_table(name, table, df)
        return {"table": table, "rows": records(getattr(ws.load(name), table))}

    @app.post("/api/cases/{name}/scenario-files/{table}")
    async def scenario_file(name: str, table: str, file: UploadFile = File(...), sheet: str | None = Form(None),
                            mapping: str | None = Form(None)):
        """Store an alternative table in scenarios/ for a ``file:<table>`` scenario."""
        if table not in COLUMNS:
            raise WorkspaceError(f"unknown table '{table}'", 404)
        with tempfile.TemporaryDirectory() as tmp:
            path = await _upload_to_temp(file, Path(tmp))
            df = _mapped(table, read_table(path, sheet=sheet), mapping)
        return {"file": ws.save_scenario_file(name, f"{table}_{Path(file.filename or 'alt').stem}", df)}

    @app.get("/api/cases/{name}/tables/{table}/export.{ext}")
    def export_table(name: str, table: str, ext: str):
        df = getattr(ws.load(name), table, None) if table in COLUMNS else None
        if df is None or ext not in ("csv", "xlsx"):
            raise WorkspaceError(f"nothing to export for {table}.{ext}", 404)
        buf = io.BytesIO()
        if ext == "csv":
            buf.write(df.to_csv(index=False, lineterminator="\n").encode("utf-8"))
            media = "text/csv"
        else:
            df.to_excel(buf, index=False, sheet_name=table)
            media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return Response(buf.getvalue(), media_type=media,
                        headers={"Content-Disposition": f'attachment; filename="{name}_{table}.{ext}"'})

    @app.post("/api/cases/{name}/import-matrix/road")
    async def import_road_matrix(name: str, distance: UploadFile = File(...), toll: UploadFile = File(...),
                                 price_year: int = Form(...)):
        with tempfile.TemporaryDirectory() as tmp:
            d_dir, t_dir = Path(tmp) / "d", Path(tmp) / "t"
            d_dir.mkdir(), t_dir.mkdir()
            dm = read_matrix(await _upload_to_temp(distance, d_dir))
            tm = read_matrix(await _upload_to_temp(toll, t_dir))
        ws.save_table(name, "road", road_from_matrices(dm, tm, price_year))
        return {"table": "road", "rows": records(ws.load(name).road)}

    @app.post("/api/cases/{name}/import-matrix/sea_paths")
    async def import_sea_matrix(name: str, file: UploadFile = File(...)):
        with tempfile.TemporaryDirectory() as tmp:
            m = read_matrix(await _upload_to_temp(file, Path(tmp)))
        ws.save_table(name, "sea_paths", sea_paths_from_matrix(m.astype(object).where(m.notna(), None)))
        return {"table": "sea_paths", "rows": records(ws.load(name).sea_paths)}

    # ------------------------------------------------------------------ checks and previews
    @app.get("/api/cases/{name}/validate")
    def validate_case(name: str):
        """Every check of io.validate on the saved case (the badge and the checks drawer of the application)."""
        rep = validate(ws.load(name))
        return {"ok": rep.ok, "checks": [c.__dict__ for c in rep.checks]}

    @app.get("/api/cases/{name}/preview/fixed-cost")
    def preview_fixed_cost(name: str):
        case = ws.load(name)
        rep = validate(case)
        if not rep.ok:
            raise WorkspaceError("the case is not valid; see /validate", 422)
        prep = prepare(case)
        sizes = prep.size_table().reset_index()
        fixed = prep.fixed.reset_index().melt(id_vars="site_id", var_name="size_id", value_name="Cf_eur")
        return {"sizes": records(sizes), "sites": records(fixed),
                "base_price_year": case.config["base_price_year"]}

    @app.post("/api/cases/{name}/preview/sizes")
    def preview_sizes(name: str, body: SizePreview):
        """Fixed cost per size (P1, default rent) from the screen's unsaved tables, computed by prep."""
        case = ws.load(name)
        if body.config is not None:
            case.config = {**case.config, **body.config}
        for table in ("sizes", "capex", "price_index"):
            rows = getattr(body, table)
            if rows is not None:
                setattr(case, table, _typed(table, pd.DataFrame(rows, columns=COLUMNS[table])))
        def relevant(cid: str) -> bool:
            head, _, rest = cid.partition(".")
            if head in ("schema", "empty"):
                return rest.split(".")[0] in ("sizes", "capex", "price_index")
            return cid in ("config.keys", "ids.sizes", "prices.index") or head in ("sizes", "capex")

        problems = [c for c in validate(case).checks if not c.ok and c.level == "error" and relevant(c.id)]
        if problems:
            return {"ok": False, "problems": [f"{c.name}: {c.detail}" for c in problems], "sizes": []}
        try:
            costs = size_costs(case)
        except (CaseError, KeyError, ValueError) as exc:
            return {"ok": False, "problems": [str(exc)], "sizes": []}
        rent = case.config.get("rent_eur_m2_month")
        table = size_table(costs, rent if rent is not None else 0.0).reset_index()
        return {"ok": True, "problems": [], "sizes": records(table),
                "base_price_year": case.config.get("base_price_year"), "rent_eur_m2_month": rent}

    @app.put("/api/cases/{name}/routes")
    async def put_routes(name: str, file: UploadFile | None = File(None)):
        """Store routes.geojson (road geometry for the map only); no file removes it."""
        path = ws.case_dir(name) / "routes.geojson"
        if file is None:
            path.unlink(missing_ok=True)
            return {"routes": None}
        try:
            data = json.loads(await file.read())
        except ValueError as exc:
            raise WorkspaceError(f"routes: not valid JSON ({exc})", 422) from exc
        if not isinstance(data, dict) or data.get("type") != "FeatureCollection":
            raise WorkspaceError("routes: expected a GeoJSON FeatureCollection", 422)
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        return {"routes": {"features": len(data.get("features", []))}}

    # road geometry from OSRM, in a background thread; one job per case
    osrm_jobs: dict[str, dict[str, Any]] = {}

    @app.post("/api/cases/{name}/routes/osrm", status_code=202)
    def start_osrm(name: str, body: OsrmRequest):
        folder = ws.case_dir(name)
        job = osrm_jobs.get(name)
        if job and job["state"] == "running":
            raise WorkspaceError("a route download is already running for this case", 409)
        job = {"state": "running", "done": 0, "total": 0, "failed": 0, "lines": None, "error": None, "cancel": False}
        osrm_jobs[name] = job

        def work() -> None:
            try:
                res = fetch_routes(folder, server=body.server or PUBLIC_SERVER, pause=body.pause,
                                   progress=lambda d, t, f: job.update(done=d, total=t, failed=f),
                                   cancelled=lambda: bool(job["cancel"]))
                job.update(state="cancelled" if res["cancelled"] else "done", lines=res["lines"])
            except Exception as exc:  # noqa: BLE001 - reported to the user
                job.update(state="error", error=str(exc))

        threading.Thread(target=work, daemon=True).start()
        return _osrm_view(job)

    @app.get("/api/cases/{name}/routes/osrm")
    def osrm_status(name: str):
        job = osrm_jobs.get(name)
        return _osrm_view(job) if job else {"state": "idle"}

    @app.delete("/api/cases/{name}/routes/osrm")
    def cancel_osrm(name: str):
        job = osrm_jobs.get(name)
        if job and job["state"] == "running":
            job["cancel"] = True
        return _osrm_view(job) if job else {"state": "idle"}

    # ------------------------------------------------------------------ runs
    # A run is one batch (scenarios x p) in a background thread (Workspace.runs); its events are kept in
    # memory and streamed to the browser; its files are written to <workspace>/runs/<run id>/.
    @app.post("/api/runs/plan")
    def run_plan(req: RunRequest):
        """Solves of a batch and their infeasibility found without the solver (constraints 7 and 9)."""
        if isinstance(req.budget, str) and req.budget != "config":
            raise WorkspaceError("budget must be a number, null or 'config'", 422)
        try:
            items = plan_batch(ws.load(req.case), req.scenarios, req.p, req.budget)
        except ScenarioError as exc:
            raise WorkspaceError(str(exc), 422) from None
        return {"total": len(items), "to_solve": sum(not i["cause"] for i in items), "items": items}

    @app.post("/api/runs", status_code=202)
    def start_run(body: RunRequest):
        if isinstance(body.budget, str) and body.budget != "config":
            raise WorkspaceError("budget must be a number, null or 'config'", 422)
        try:
            run = ws.runs.start(body.case, body.scenarios, body.p, body.budget, body.time_limit,
                                body.second_best)
        except ScenarioError as exc:
            raise WorkspaceError(str(exc), 422) from None
        return run.meta()

    @app.get("/api/runs")
    def runs():
        return ws.list_runs()

    @app.get("/api/runs/{run_id}")
    def get_run(run_id: str):
        return ws.run_json(run_id)

    @app.post("/api/runs/{run_id}/cancel")
    def cancel_run(run_id: str):
        run = ws.runs.get(run_id)
        run.cancel.set()
        return {"id": run_id, "cancel_requested": True}

    @app.get("/api/runs/{run_id}/events")
    async def run_events(run_id: str, request: Request):
        run = ws.runs.get(run_id)

        async def stream():
            i = 0
            while True:
                while i < len(run.events):
                    e = run.events[i]
                    i += 1
                    yield f"event: {e['type']}\ndata: {json.dumps(e, default=str)}\n\n"
                    if e["type"] in ws.runs.TERMINAL:
                        return
                if await request.is_disconnected():
                    return
                await asyncio.sleep(0.1)

        return StreamingResponse(stream(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache"})

    @app.get("/api/runs/{run_id}/solutions/{folder}")
    def solution(run_id: str, folder: str):
        return json.loads(ws.run_file(run_id, folder, "solution.json").read_text(encoding="utf-8"))

    @app.get("/api/runs/{run_id}/workbook/{folder}")
    def solution_workbook(run_id: str, folder: str):
        """One XLSX with the tables of one solve (open sites, assignment, costs)."""
        tables = {}
        for sheet in ("open_sites", "assignment", "costs"):
            try:
                tables[sheet] = pd.read_csv(ws.run_file(run_id, folder, f"{sheet}.csv"))
            except WorkspaceError:
                continue                     # an infeasible solve has no solution tables
        if not tables:
            raise WorkspaceError(f"{folder}: no solution tables", 404)
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine="openpyxl") as xw:
            for sheet, df in tables.items():
                df.to_excel(xw, sheet_name=sheet, index=False)
        return Response(buf.getvalue(), headers={"Content-Disposition": f'attachment; filename="{folder}.xlsx"'},
                        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    @app.get("/api/runs/{run_id}/files/{folder}/{filename}")
    def run_file(run_id: str, folder: str, filename: str):
        path = ws.run_file(run_id, folder, filename)
        return FileResponse(path, filename=f"{folder}_{filename}")

    @app.get("/api/runs/{run_id}/summary.{ext}")
    def summary_file(run_id: str, ext: str):
        d = ws.run_dir(run_id)
        meta = json.loads((d / "run.json").read_text(encoding="utf-8"))
        if ext not in ("csv", "xlsx") or not meta.get("summary"):
            raise WorkspaceError("summary not available", 404)
        path = d / (Path(meta["summary"]).stem + f".{ext}")
        return FileResponse(path, filename=f"{run_id}_summary.{ext}")

    # ------------------------------------------------------------------ user interface
    if (STATIC / "index.html").exists():
        app.mount("/", StaticFiles(directory=STATIC, html=True), name="ui")
    else:
        @app.get("/", response_class=HTMLResponse)
        def placeholder():
            return PLACEHOLDER

    return app
