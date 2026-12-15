"""Road geometry of the node-site pairs of a case from an OSRM server, as routes.geojson (map display only).

For a pair without a ship: one LineString node -> site. For a pair with a ship (sea_paths + sea_legs + ports with
coordinates): road from the node to the first port (part "node"), the legs in travel order with road between two
legs that do not share a port (part "via1", "via2", ...), and road from the last port to the site (part "site").
A leg the server cannot route is skipped; the map then draws it straight.

The geometry changes no cost: the solver uses the distances of road.csv. Answers are cached next to the output, so
an interrupted run continues where it stopped. Route data © OpenStreetMap contributors (ODbL).
"""
from __future__ import annotations

import json
import math
import time
import urllib.request
from pathlib import Path
from collections.abc import Callable

import pandas as pd

PUBLIC_SERVER = "https://router.project-osrm.org"
CACHE_NAME = ".osrm_cache.json"

Point = tuple[float, float]          # (lat, lon)
Fetch = Callable[[str], dict]        # URL -> OSRM answer


def haversine_km(a: Point, b: Point) -> float:
    (lat1, lon1), (lat2, lon2) = a, b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def simplify(pts: list[list[float]], tol: float) -> list[list[float]]:
    """Ramer-Douglas-Peucker in degrees (iterative)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = pts[i], pts[j]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy) or 1e-12
        best, k_best = -1.0, -1
        for k in range(i + 1, j):
            d = abs(dy * pts[k][0] - dx * pts[k][1] + x2 * y1 - y2 * x1) / norm
            if d > best:
                best, k_best = d, k
        if best > tol:
            keep[k_best] = True
            stack += [(i, k_best), (k_best, j)]
    return [p for p, k in zip(pts, keep) if k]


def _points(path: Path, key: str) -> dict[str, Point]:
    df = pd.read_csv(path).dropna(subset=["lat", "lon"])
    return {str(r[key]): (float(r["lat"]), float(r["lon"])) for _, r in df.iterrows()}


def leg_order(legs: list[tuple[str, str]], start: Point, ports: dict[str, Point]) -> list[tuple[str, str]] | None:
    """Legs of one pair in travel order, each as (from port, to port): from start always the leg with the nearest
    port next. Consecutive legs that do not share a port are joined by road. None if a port has no coordinates."""
    if any(p not in ports for leg in legs for p in leg):
        return None
    out: list[tuple[str, str]] = []
    rest, here = list(legs), start
    while rest:
        a, b = min(rest, key=lambda lg: min(haversine_km(here, ports[lg[0]]), haversine_km(here, ports[lg[1]])))
        rest.remove((a, b))
        leg = (a, b) if haversine_km(here, ports[a]) <= haversine_km(here, ports[b]) else (b, a)
        out.append(leg)
        here = ports[leg[1]]
    return out


def route_legs(case: Path) -> list[tuple[dict, Point, Point]]:
    """(properties, start, end) of every road line to fetch: one per pair, two per pair with a ship."""
    nodes, sites = _points(case / "nodes.csv", "node_id"), _points(case / "sites.csv", "site_id")
    road = pd.read_csv(case / "road.csv", dtype=str)
    ports: dict[str, Point] = {}
    legs_of: dict[tuple[str, str], list[str]] = {}
    legs: dict[str, tuple[str, str]] = {}
    if all((case / f).exists() for f in ("ports.csv", "sea_paths.csv", "sea_legs.csv")):
        ports = _points(case / "ports.csv", "port_id")
        for r in pd.read_csv(case / "sea_paths.csv", dtype=str).itertuples():
            legs_of.setdefault((r.node_id, r.site_id), []).append(r.leg_id)
        legs = {r.leg_id: (r.port_a, r.port_b) for r in pd.read_csv(case / "sea_legs.csv", dtype=str).itertuples()}
    out: list[tuple[dict, Point, Point]] = []
    for r in road.itertuples():
        n, s = nodes.get(r.node_id), sites.get(r.site_id)
        if not n or not s:
            continue
        props = {"node_id": r.node_id, "site_id": r.site_id}
        ids = legs_of.get((r.node_id, r.site_id), [])
        order = leg_order([legs[i] for i in ids], n, ports) if ids and all(i in legs for i in ids) else None
        if order:
            out.append(({**props, "part": "node"}, n, ports[order[0][0]]))
            for k in range(1, len(order)):          # road between two legs that do not share a port
                if order[k][0] != order[k - 1][1]:
                    out.append(({**props, "part": f"via{k}"}, ports[order[k - 1][1]], ports[order[k][0]]))
            out.append(({**props, "part": "site"}, ports[order[-1][1]], s))
        else:
            out.append((props, n, s))
    return out


def _http_fetch(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "recycling-network-optimization (route display)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def fetch_routes(case: Path, out: Path | None = None, server: str = PUBLIC_SERVER, pause: float = 1.0,
                 tolerance: float = 0.0003, progress: Callable[[int, int, int], None] | None = None,
                 cancelled: Callable[[], bool] | None = None, fetch: Fetch | None = None) -> dict:
    """Write routes.geojson for the case; returns {"lines", "legs", "failed", "cancelled"}.

    progress(done legs, all legs, failed) is called after every leg; cancelled() stops the run (nothing is written).
    """
    out = out or case / "routes.geojson"
    fetch = fetch or _http_fetch
    cache_path = out.parent / CACHE_NAME
    cache: dict[str, dict] = json.loads(cache_path.read_text("utf-8")) if cache_path.exists() else {}
    lines = route_legs(case)
    keys = list(dict.fromkeys(f"{a[1]:.6f},{a[0]:.6f};{b[1]:.6f},{b[0]:.6f}" for _, a, b in lines))
    failed = 0
    for k, key in enumerate(keys, 1):
        if cancelled and cancelled():
            return {"lines": 0, "legs": len(keys), "failed": failed, "cancelled": True}
        if key not in cache:
            try:
                ans = fetch(f"{server.rstrip('/')}/route/v1/driving/{key}?overview=full&geometries=geojson")
                rt = (ans.get("routes") or [None])[0]
                cache[key] = ({"km": round(rt["distance"] / 1000, 2),
                               "coords": [[round(x, 5), round(y, 5)]
                                          for x, y in simplify(rt["geometry"]["coordinates"], tolerance)]}
                              if rt else {})
                cache_path.write_text(json.dumps(cache), "utf-8")
            except Exception:  # noqa: BLE001 - a network error skips the leg; it is tried again on the next run
                failed += 1
            if pause:
                time.sleep(pause)
        if progress:
            progress(k, len(keys), failed)
    feats = []
    for props, a, b in lines:
        rt = cache.get(f"{a[1]:.6f},{a[0]:.6f};{b[1]:.6f},{b[0]:.6f}")
        if rt:
            feats.append({"type": "Feature", "properties": {**props, "osrm_km": rt["km"]},
                          "geometry": {"type": "LineString", "coordinates": rt["coords"]}})
    doc = {"type": "FeatureCollection", "features": feats}
    out.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), "utf-8")
    return {"lines": len(feats), "legs": len(keys), "failed": failed, "cancelled": False}
