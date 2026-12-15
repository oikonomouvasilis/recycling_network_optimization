"""Synthetic cases of any size for scale tests: random nodes and sites in a 6 x 4 degree box,
road distance = 1.3 x great-circle distance, four sizes; prices and the rest from the toy case."""
from __future__ import annotations

import numpy as np
import pandas as pd

from recycling_network_optimization.io import Case, load_case


def synthetic_case(toy_folder, n_nodes: int, n_sites: int, seed: int = 1, demand_per_node_t: float = 1500.0) -> Case:
    rng = np.random.default_rng(seed)
    base = load_case(toy_folder)
    year = int(base.config["base_price_year"])
    nodes = pd.DataFrame({"node_id": [f"N{k:04d}" for k in range(n_nodes)], "name": [f"Node {k}" for k in range(n_nodes)],
                          "region": "R", "lat": rng.uniform(36, 40, n_nodes), "lon": rng.uniform(20, 26, n_nodes),
                          "demand_t": np.round(rng.lognormal(0, 0.8, n_nodes) / np.exp(0.32) * demand_per_node_t, 1)})
    sites = pd.DataFrame({"site_id": [f"S{k:03d}" for k in range(n_sites)], "name": [f"Site {k}" for k in range(n_sites)],
                          "lat": rng.uniform(36, 40, n_sites), "lon": rng.uniform(20, 26, n_sites),
                          "rent_eur_m2_month": np.round(rng.uniform(2, 8, n_sites), 2), "active": 1})
    caps = [25000, 50000, 75000, 100000]
    sizes = pd.DataFrame({"size_id": [f"Z{c // 1000}" for c in caps], "capacity_t": caps,
                          "opex_eur_year": [900000, 1500000, 2000000, 2500000], "area_m2": [3000, 5000, 7000, 9000],
                          "price_year": year})
    capex = pd.DataFrame([{"size_id": z, "component": c, "capex_eur": v * k, "life_years": n, "price_year": year}
                          for z, k in zip(sizes.size_id, [1, 1.7, 2.3, 2.9])
                          for c, v, n in [("equipment", 4e6, 15), ("works", 1.5e6, 30)]])
    la, lo = np.radians(nodes.lat.to_numpy())[:, None], np.radians(nodes.lon.to_numpy())[:, None]
    lb, lob = np.radians(sites.lat.to_numpy())[None, :], np.radians(sites.lon.to_numpy())[None, :]
    h = np.sin((lb - la) / 2) ** 2 + np.cos(la) * np.cos(lb) * np.sin((lob - lo) / 2) ** 2
    d = 1.3 * 2 * 6371 * np.arcsin(np.sqrt(h))
    road = pd.DataFrame({"node_id": np.repeat(nodes.node_id, n_sites).to_numpy(),
                         "site_id": np.tile(sites.site_id, n_nodes), "distance_km": np.round(d.ravel(), 2),
                         "toll_eur_oneway": np.round(0.05 * d.ravel(), 2), "price_year": year})
    cfg = dict(base.config, case=f"synthetic_{n_nodes}x{n_sites}", p=[2, 3, 4], payload_t=5, payload_max_t=5.5)
    return Case(config=cfg, nodes=nodes, sites=sites, sizes=sizes, capex=capex, road=road,
                price_index=base.price_index)
