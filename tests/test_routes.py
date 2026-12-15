"""Road geometry from OSRM (map display only): legs, ports, cache, cancel, API job. No network: a fake server."""
import json
import time

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from recycling_network_optimization import routes
from recycling_network_optimization.api import create_app
from recycling_network_optimization.examples import example_path


def fake_fetch(calls):
    def fetch(url):
        calls.append(url)
        a, b = url.split("/driving/")[1].split("?")[0].split(";")
        (x1, y1), (x2, y2) = (map(float, a.split(",")), map(float, b.split(",")))
        mid = [(x1 + x2) / 2 + 0.1, (y1 + y2) / 2]
        return {"routes": [{"distance": 12345.0, "geometry": {"coordinates": [[x1, y1], mid, [x2, y2]]}}]}
    return fetch


@pytest.fixture()
def toy(tmp_path):
    import shutil
    d = tmp_path / "toy"
    shutil.copytree(example_path("toy"), d)
    return d


def test_one_line_per_pair_and_cache(toy):
    calls = []
    res = routes.fetch_routes(toy, pause=0, fetch=fake_fetch(calls))
    road = pd.read_csv(toy / "road.csv")
    g = json.loads((toy / "routes.geojson").read_text("utf-8"))
    # one line per pair, two per pair with a ship whose ports have coordinates
    assert res["lines"] == len(g["features"]) == len(routes.route_legs(toy)) >= len(road) and not res["failed"]
    f = g["features"][0]
    assert {"node_id", "site_id", "osrm_km"} <= set(f["properties"]) and len(f["geometry"]["coordinates"]) == 3
    n = len(calls)
    routes.fetch_routes(toy, pause=0, fetch=fake_fetch(calls))          # second run: all from the cache
    assert len(calls) == n


def test_ship_pair_goes_through_its_ports(toy):
    nodes, sites = pd.read_csv(toy / "nodes.csv"), pd.read_csv(toy / "sites.csv")
    n, s = nodes.iloc[0], sites.iloc[0]
    pd.DataFrame([{"port_id": "PA", "name": "a", "lat": n.lat + 0.01, "lon": n.lon},
                  {"port_id": "PB", "name": "b", "lat": s.lat + 0.01, "lon": s.lon}]).to_csv(toy / "ports.csv", index=False)
    pd.DataFrame([{"leg_id": "L1", "port_a": "PB", "port_b": "PA", "truck_fare_eur_oneway": 10, "price_year": 2025}]
                 ).to_csv(toy / "sea_legs.csv", index=False)
    pd.DataFrame([{"node_id": n.node_id, "site_id": s.site_id, "leg_id": "L1"}]).to_csv(toy / "sea_paths.csv", index=False)
    legs = [(p, a, b) for p, a, b in routes.route_legs(toy) if p["node_id"] == n.node_id and p["site_id"] == s.site_id]
    assert [p["part"] for p, _, _ in legs] == ["node", "site"]
    assert legs[0][1] == (n.lat, n.lon) and legs[0][2] == (n.lat + 0.01, n.lon)      # node -> its nearer port PA
    assert legs[1][1] == (s.lat + 0.01, s.lon) and legs[1][2] == (s.lat, s.lon)      # other port PB -> site


def test_leg_order():
    ports = {"A": (39.1, 26.5), "P": (37.9, 23.6), "H": (35.3, 25.1), "C": (39.6, 19.9), "I": (39.5, 20.3)}
    assert routes.leg_order([("P", "H"), ("P", "A")], (39.2, 26.4), ports) == [("A", "P"), ("P", "H")]
    assert routes.leg_order([("P", "H")], (35.2, 25.0), ports) == [("H", "P")]
    # legs that do not share a port: road from I to P between them
    assert routes.leg_order([("P", "H"), ("I", "C")], (39.62, 19.92), ports) == [("C", "I"), ("P", "H")]
    assert routes.leg_order([("P", "X")], (0, 0), ports) is None


def test_cancel_writes_nothing(toy):
    res = routes.fetch_routes(toy, pause=0, fetch=fake_fetch([]), cancelled=lambda: True)
    assert res["cancelled"] and not (toy / "routes.geojson").exists()


def test_failed_leg_is_skipped_and_retried(toy):
    def broken(url):
        raise OSError("offline")
    res = routes.fetch_routes(toy, pause=0, fetch=broken)
    assert res["failed"] == res["legs"] and res["lines"] == 0
    assert routes.fetch_routes(toy, pause=0, fetch=fake_fetch([]))["lines"] > 0


def test_api_job(tmp_path, monkeypatch):
    monkeypatch.setattr(routes, "_http_fetch", fake_fetch([]))
    with TestClient(create_app(tmp_path / "ws")) as c:
        c.post("/api/cases", json={"name": "t", "example": "toy"}).raise_for_status()
        assert c.get("/api/cases/t/routes/osrm").json() == {"state": "idle"}
        assert c.post("/api/cases/t/routes/osrm", json={"pause": 0}).status_code == 202
        for _ in range(200):
            st = c.get("/api/cases/t/routes/osrm").json()
            if st["state"] != "running":
                break
            time.sleep(0.02)
        assert st["state"] == "done" and st["lines"] > 0 and st["done"] == st["total"]
        assert c.get("/api/cases/t").json()["routes"]["type"] == "FeatureCollection"
