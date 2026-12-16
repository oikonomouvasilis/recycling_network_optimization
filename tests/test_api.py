"""HTTP API: T10 (same results as the command line) and endpoint checks."""
import io
import json
import time

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from recycling_network_optimization.api import create_app
from recycling_network_optimization.cli import main


@pytest.fixture()
def client(tmp_path):
    with TestClient(create_app(tmp_path / "ws")) as c:
        yield c


def wait(client, run_id, timeout=120):
    t0 = time.time()
    while time.time() - t0 < timeout:
        r = client.get(f"/api/runs/{run_id}").json()
        if r["status"] in ("done", "cancelled", "error"):
            return r
        time.sleep(0.05)
    raise TimeoutError(run_id)


def run_via_api(client, case, **body):
    client.post("/api/cases", json={"name": case, "example": case}).raise_for_status()
    r = client.post("/api/runs", json={"case": case, **body})
    assert r.status_code == 202, r.text
    return wait(client, r.json()["id"])


def cli_summary(root, tmp_path, case, *args):
    out = tmp_path / f"cli_{case}"
    assert main(["run", "--case", str(root / "cases" / case), "--out", str(out), *args]) == 0
    return pd.read_csv(next(out.glob("*_summary.csv")))


def _text(x):
    return x if isinstance(x, str) else ""


# ---------------------------------------------------------------- T10
@pytest.mark.parametrize("case,body,args", [
    ("toy", {"scenarios": "all"}, ["--scenarios", "all"]),
    ("greece", {"scenarios": "base"}, ["--scenarios", "base"]),
])
def test_t10_api_equals_cli(client, root, tmp_path, case, body, args):
    run = run_via_api(client, case, **body)
    assert run["status"] == "done", run
    api = pd.DataFrame(run["rows"])
    cli = cli_summary(root, tmp_path, case, *args)
    assert len(api) == len(cli)
    for (_, a), (_, b) in zip(api.iterrows(), cli.iterrows()):
        assert (a.scenario, a.p, a.status) == (b.scenario, b.p, b.status)
        assert _text(a.open_sites) == _text(b.open_sites)
        if a.status == "optimal":
            assert a.total_eur == pytest.approx(b.total_eur, rel=1e-12)
            assert a.investment_eur == pytest.approx(b.investment_eur, rel=1e-12)


# ---------------------------------------------------------------- cases
def test_health_and_examples(client):
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/examples").json() == ["greece", "toy"]
    assert "frontend" in client.get("/").text or "<html" in client.get("/").text.lower()


def test_unchanged_copy_of_example(client):
    assert client.get("/api/examples/toy/copy").json() == {"name": None}
    client.post("/api/cases", json={"name": "t1", "example": "toy"}).raise_for_status()
    assert client.get("/api/examples/toy/copy").json() == {"name": "t1"}
    cfg = client.get("/api/cases/t1").json()["config"]
    client.put("/api/cases/t1/config", json={**cfg, "p": 2}).raise_for_status()      # changed: no longer a copy
    assert client.get("/api/examples/toy/copy").json() == {"name": None}
    assert client.get("/api/examples/nope/copy").status_code == 404


def test_create_from_example_and_read(client):
    r = client.post("/api/cases", json={"name": "g1", "example": "greece"})
    assert r.status_code == 201
    case = r.json()
    assert len(case["tables"]["nodes"]) == 39 and case["config"]["p"] == [2, 3, 4, 5]
    assert client.post("/api/cases", json={"name": "g1", "example": "greece"}).status_code == 409
    assert [c["name"] for c in client.get("/api/cases").json()] == ["g1"]
    assert client.get("/api/cases/g1/validate").json()["ok"] is True


def test_empty_case_is_invalid_until_filled(client):
    assert client.post("/api/cases", json={"name": "new"}).status_code == 201
    v = client.get("/api/cases/new/validate").json()
    assert v["ok"] is False


@pytest.mark.parametrize("bad", ["../x", "a/b", "..", "x" * 65, "", "a b"])
def test_rejects_bad_names(client, bad):
    r = client.post("/api/cases", json={"name": bad})
    assert r.status_code in (400, 404, 422)


def test_path_traversal_on_files(client):
    run = run_via_api(client, "toy", scenarios="base", p=[1])
    rid = run["id"]
    folder = run["rows"][0]["folder"]
    assert client.get(f"/api/runs/{rid}/files/{folder}/solution.json").status_code == 200
    assert client.get(f"/api/runs/{rid}/files/{folder}/config.yaml").status_code == 404
    assert client.get(f"/api/runs/{rid}/files/..%2F..%2Fcases/solution.json").status_code == 404
    assert client.get("/api/runs/..%2Fcases/summary.csv").status_code in (400, 404)


def test_save_config_and_table(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    case = client.get("/api/cases/t").json()
    cfg = case["config"]
    cfg["diesel_eur_l"] = 1.8
    assert client.put("/api/cases/t/config", json=cfg).json()["diesel_eur_l"] == 1.8
    nodes = case["tables"]["nodes"]
    nodes[0]["demand_t"] = 3100
    r = client.put("/api/cases/t/tables/nodes", json={"rows": nodes})
    assert r.status_code == 200 and r.json()["rows"][0]["demand_t"] == 3100
    nodes[0]["demand_t"] = "abc"
    assert client.put("/api/cases/t/tables/nodes", json={"rows": nodes}).status_code == 422
    nodes[0]["demand_t"] = 3000
    client.put("/api/cases/t/tables/nodes", json={"rows": nodes})
    assert client.put("/api/cases/t/tables/ports", json={"rows": None}).status_code == 200
    assert client.get("/api/cases/t").json()["tables"]["ports"] is None
    assert client.put("/api/cases/t/tables/road", json={"rows": None}).status_code == 400
    assert client.put("/api/cases/t/tables/nodes", json={"rows": [{"node_id": "A"}]}).status_code == 422


def test_import_semicolon_csv_and_xlsx(client, toy):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    buf = io.StringIO()
    toy.nodes.assign(demand_t=toy.nodes.demand_t + 0.5).to_csv(buf, sep=";", decimal=",", index=False)
    r = client.post("/api/cases/t/import/nodes", files={"file": ("nodes.csv", buf.getvalue().encode("utf-8"))})
    assert r.status_code == 200 and r.json()["rows"][0]["demand_t"] == 3000.5
    xb = io.BytesIO()
    toy.sizes.to_excel(xb, index=False, sheet_name="sizes")
    r = client.post("/api/cases/t/import/sizes", files={"file": ("s.xlsx", xb.getvalue())}, data={"sheet": "sizes"})
    assert r.status_code == 200 and len(r.json()["rows"]) == 2
    assert client.post("/api/cases/t/import/nodes", files={"file": ("x.pdf", b"%PDF")}).status_code == 415


def test_import_matrices(client, toy):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    d = toy.road.pivot(index="node_id", columns="site_id", values="distance_km").to_csv(sep=";", decimal=",")
    t = toy.road.pivot(index="node_id", columns="site_id", values="toll_eur_oneway").to_csv(sep=";", decimal=",")
    r = client.post("/api/cases/t/import-matrix/road", data={"price_year": "2025"},
                    files={"distance": ("d.csv", d.encode()), "toll": ("t.csv", t.encode())})
    assert r.status_code == 200 and len(r.json()["rows"]) == 14
    sea = "node_id;S1;S2;S3\nE;F1;F1;\n"
    r = client.post("/api/cases/t/import-matrix/sea_paths", files={"file": ("s.csv", sea.encode())})
    assert r.status_code == 200 and len(r.json()["rows"]) == 2
    assert client.get("/api/cases/t/validate").json()["ok"] is True


def test_preview_fixed_cost(client):
    client.post("/api/cases", json={"name": "g", "example": "greece"})
    pv = client.get("/api/cases/g/preview/fixed-cost").json()
    assert [s["size_id"] for s in pv["sizes"]] == ["Z25", "Z50", "Z75", "Z100"]
    assert pv["sizes"][0]["Cf_eur"] == pytest.approx(2288683.94559348, rel=1e-7)
    assert len(pv["sites"]) == 28 * 4


# ---------------------------------------------------------------- runs
def test_sse_progress_to_end(client):
    client.post("/api/cases", json={"name": "toy", "example": "toy"})
    rid = client.post("/api/runs", json={"case": "toy", "scenarios": "all"}).json()["id"]
    events = []
    with client.stream("GET", f"/api/runs/{rid}/events") as s:
        for line in s.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    types = [e["type"] for e in events]
    assert types[0] == "start" and types[-1] == "done"
    assert types.count("solve_done") == events[0]["total"] == 8
    run = wait(client, rid)
    assert run["status"] == "done" and len(run["rows"]) == 8
    assert client.get(f"/api/runs/{rid}/summary.xlsx").status_code == 200
    assert client.get("/api/runs").json()[0]["id"] == rid


def test_cancel(client):
    client.post("/api/cases", json={"name": "g", "example": "greece"})
    rid = client.post("/api/runs", json={"case": "g", "scenarios": "all"}).json()["id"]
    assert client.post(f"/api/runs/{rid}/cancel").json()["cancel_requested"] is True
    run = wait(client, rid)
    assert run["status"] == "cancelled"
    assert run["solved"] < 17 * 4


def test_one_run_at_a_time_and_bad_requests(client):
    client.post("/api/cases", json={"name": "g", "example": "greece"})
    rid = client.post("/api/runs", json={"case": "g", "scenarios": "base"}).json()["id"]
    assert client.post("/api/runs", json={"case": "g"}).status_code == 409
    wait(client, rid)
    assert client.post("/api/runs", json={"case": "g", "scenarios": "NOPE"}).status_code == 422
    assert client.post("/api/runs", json={"case": "g", "budget": "lots"}).status_code == 422
    assert client.post("/api/runs", json={"case": "missing"}).status_code == 404


def test_budget_via_api(client):
    run = run_via_api(client, "greece", scenarios="base", p=[2, 3], budget=35_000_000)
    rows = {r["p"]: r for r in run["rows"]}
    assert rows[2]["status"] == "infeasible" and rows[2]["cause"].startswith("budget (9)")
    assert rows[3]["status"] == "optimal" and rows[3]["investment_eur"] <= 35_000_000


# ---------------------------------------------------------------- 5.8 additions
def test_bad_table_is_not_written(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    nodes = client.get("/api/cases/t").json()["tables"]["nodes"]
    nodes[0]["demand_t"] = "abc"
    assert client.put("/api/cases/t/tables/nodes", json={"rows": nodes}).status_code == 422
    assert client.get("/api/cases/t").json()["tables"]["nodes"][0]["demand_t"] == 3000


def test_ids_filled_automatically(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    nodes = client.get("/api/cases/t").json()["tables"]["nodes"]
    nodes.append({"node_id": "", "name": "New", "region": "", "lat": 40.0, "lon": 21.0, "demand_t": 100})
    nodes.append({"node_id": None, "name": "New2", "region": "", "lat": 40.1, "lon": 21.1, "demand_t": 100})
    rows = client.put("/api/cases/t/tables/nodes", json={"rows": nodes}).json()["rows"]
    assert [r["node_id"] for r in rows[-2:]] == ["N01", "N02"]


def test_preview_and_mapped_import(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    text = "Municipality;Latitude;Longitude;Tonnes\nAlpha;40,1;20,5;1200,5\nBeta;40,2;20,6;800\n"
    pv = client.post("/api/files/preview", files={"file": ("m.csv", text.encode())}).json()
    assert pv["columns"] == ["Municipality", "Latitude", "Longitude", "Tonnes"] and pv["decimal"] == ","
    mapping = {"name": "Municipality", "lat": "Latitude", "lon": "Longitude", "demand_t": "Tonnes"}
    r = client.post("/api/cases/t/import/nodes", files={"file": ("m.csv", text.encode())},
                    data={"mapping": json.dumps(mapping)})
    assert r.status_code == 200, r.text
    rows = r.json()["rows"]
    assert [x["node_id"] for x in rows] == ["N01", "N02"] and rows[0]["demand_t"] == 1200.5
    assert rows[0]["region"] == ""
    bad = {"name": "Nope"}
    assert client.post("/api/cases/t/import/nodes", files={"file": ("m.csv", text.encode())},
                       data={"mapping": json.dumps(bad)}).status_code == 422


def test_preview_xlsx_sheets(client, toy):
    xb = io.BytesIO()
    with pd.ExcelWriter(xb) as w:
        toy.nodes.to_excel(w, index=False, sheet_name="first")
        toy.sites.to_excel(w, index=False, sheet_name="second")
    pv = client.post("/api/files/preview", files={"file": ("b.xlsx", xb.getvalue())}, data={"sheet": "second"}).json()
    assert pv["sheets"] == ["first", "second"] and "site_id" in pv["columns"] and pv["n_rows"] == 3


def test_export_table(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    r = client.get("/api/cases/t/tables/nodes/export.csv")
    assert r.status_code == 200 and r.text.startswith("node_id,name")
    r = client.get("/api/cases/t/tables/sites/export.xlsx")
    assert r.status_code == 200 and len(pd.read_excel(io.BytesIO(r.content))) == 3
    assert client.get("/api/cases/t/tables/nodes/export.pdf").status_code == 404


def test_scenario_file_upload_and_run(client, toy):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    alt = toy.road.assign(distance_km=toy.road.distance_km * 1.5).to_csv(index=False)
    f = client.post("/api/cases/t/scenario-files/road", files={"file": ("long.csv", alt.encode())}).json()["file"]
    assert f == "road_long.csv"
    sc = client.get("/api/cases/t").json()["tables"]["scenarios"]
    sc.append({"scenario_id": "ALT", "parameter": "file:road", "value": f, "description": "longer roads"})
    assert client.put("/api/cases/t/tables/scenarios", json={"rows": sc}).status_code == 200
    rid = client.post("/api/runs", json={"case": "t", "scenarios": ["BASE", "ALT"], "p": [2]}).json()["id"]
    run = wait(client, rid)
    rows = {r["scenario"]: r for r in run["rows"]}
    assert rows["ALT"]["total_eur"] > rows["BASE"]["total_eur"]


def test_preview_sizes_unsaved(client):
    client.post("/api/cases", json={"name": "g", "example": "greece"})
    saved = client.get("/api/cases/g/preview/fixed-cost").json()["sizes"]
    pv = client.post("/api/cases/g/preview/sizes", json={}).json()
    assert pv["ok"] and [s["Cf_eur"] for s in pv["sizes"]] == pytest.approx([s["Cf_eur"] for s in saved], rel=1e-12)
    case = client.get("/api/cases/g").json()
    capex = [dict(r, capex_eur=r["capex_eur"] * 2) for r in case["tables"]["capex"]]
    pv2 = client.post("/api/cases/g/preview/sizes", json={"capex": capex, "config": {"discount_rate": 0.0}}).json()
    assert pv2["ok"] and pv2["sizes"][0]["investment_eur"] == pytest.approx(2 * pv["sizes"][0]["investment_eur"])
    assert client.get("/api/cases/g").json()["tables"]["capex"][0]["capex_eur"] == case["tables"]["capex"][0]["capex_eur"]
    capex[0]["capex_eur"] = None
    bad = client.post("/api/cases/g/preview/sizes", json={"capex": capex}).json()
    assert not bad["ok"] and any("capex" in p for p in bad["problems"])


def test_routes_upload(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    gj = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"node_id": "A", "site_id": "S1"},
          "geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]}}]}
    r = client.put("/api/cases/t/routes", files={"file": ("r.geojson", json.dumps(gj).encode())})
    assert r.json() == {"routes": {"features": 1}}
    assert client.get("/api/cases/t").json()["routes"]["features"][0]["properties"]["site_id"] == "S1"
    assert client.put("/api/cases/t/routes", files={"file": ("r.geojson", b"[1]")}).status_code == 422
    client.put("/api/cases/t/routes")
    assert client.get("/api/cases/t").json()["routes"] is None


def test_run_plan_reports_prechecked_infeasible(client):
    client.post("/api/cases", json={"name": "g", "example": "greece"})
    plan = client.post("/api/runs/plan", json={"case": "g", "scenarios": "all"}).json()
    assert plan["total"] == 17 * 4
    bad = {(i["scenario"], i["p"]) for i in plan["items"] if i["cause"]}
    assert {("SC06", 2), ("SC15", 2)} <= bad
    assert all("capacity (7)" in i["cause"] for i in plan["items"] if i["cause"])
    assert client.post("/api/runs/plan", json={"case": "g", "scenarios": ["NOPE"]}).status_code == 422


def test_inactive_scenario_skipped_by_all(client):
    client.post("/api/cases", json={"name": "t", "example": "toy"})
    sc = client.get("/api/cases/t").json()["tables"]["scenarios"]
    first = sc[0]["scenario_id"]
    rows = [dict(r, active=0 if r["scenario_id"] == first else None) for r in sc]
    assert client.put("/api/cases/t/tables/scenarios", json={"rows": rows}).status_code == 200
    plan = client.post("/api/runs/plan", json={"case": "t", "scenarios": "all"}).json()
    assert first not in {i["scenario"] for i in plan["items"]}
    plan = client.post("/api/runs/plan", json={"case": "t", "scenarios": [first]}).json()
    assert {i["scenario"] for i in plan["items"]} == {first}


def test_solution_workbook_and_stability(client):
    client.post("/api/cases", json={"name": "toy", "example": "toy"})
    rid = client.post("/api/runs", json={"case": "toy", "scenarios": "all"}).json()["id"]
    run = wait(client, rid)
    ok = next(r for r in run["rows"] if r["status"] == "optimal")
    wb = client.get(f"/api/runs/{rid}/workbook/{ok['folder']}")
    assert wb.status_code == 200
    sheets = pd.read_excel(io.BytesIO(wb.content), sheet_name=None)
    assert set(sheets) == {"open_sites", "assignment", "costs"} and len(sheets["assignment"]) > 0
    base = [r for r in run["rows"] if r["scenario"] == "BASE"]
    assert all(r["same_layout"] and r["changed_assignments"] == 0 for r in base)


def test_requests_from_other_sites_refused(client):
    """A page of another site cannot change a case (cross-site form posts); the app itself and tools can."""
    client.post("/api/cases", json={"name": "c1", "example": "toy"})
    csv = io.BytesIO(b"node_id,name,region,lat,lon,demand_t\nN1,a,r,40,22,10\n")
    files = {"file": ("nodes.csv", csv, "text/csv")}
    r = client.post("/api/cases/c1/import/nodes", files=files, headers={"Origin": "https://example.org"})
    assert r.status_code == 403
    assert len(client.get("/api/cases/c1").json()["tables"]["nodes"]) > 1      # unchanged
    assert client.get("/api/cases", headers={"Origin": "https://example.org"}).status_code == 200   # reading is allowed
    for origin in ("http://127.0.0.1:8765", "http://localhost:5173", None):
        csv.seek(0)
        headers = {"Origin": origin} if origin else {}
        assert client.post("/api/cases/c1/import/nodes", files=files, headers=headers).status_code == 200
