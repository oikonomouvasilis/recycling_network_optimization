"""Cost parameters computed before the solver (model formulation v1.2, P1-P4).

All money amounts are in base-year prices.

P1   C^f_is = sum_m CRF(r, N_m) * C^EQ_sm + C^OP_s + 12 * A_s * rho_i
P2   T_j    = ceil(W_j / Q)
P3   L_ij   = d_ij / 100 * [2 * T_j * g^E + (g^L - g^E) * W_j / Q^max]
P4   C^A_ij = 2 * T_j * (tau_ij + f_ij) + L_ij * (C^D + e^D * c_CO2 / 1000)

f_ij is the sum of the one-way fares of the sea legs of pair (i, j); 0 without sea legs.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import pandas as pd

from .io import Case

# Tolerance for the ceiling in P2, so that W_j / Q = 3.0000000000001 counts as 3 trips.
_CEIL_EPS = 1e-9


def crf(rate: float, years: float) -> float:
    """Capital recovery factor CRF(r, N) = r (1+r)^N / ((1+r)^N - 1); 1/N for r = 0."""
    rate, years = float(rate), float(years)
    if years <= 0:
        raise ValueError("life must be positive")
    if rate == 0:
        return 1.0 / years
    g = (1.0 + rate) ** years
    return rate * g / (g - 1.0)


def trips(demand: float, payload: float) -> int:
    """T_j = ceil(W_j / Q)."""
    return int(math.ceil(demand / payload - _CEIL_EPS))


@dataclass
class Prepared:
    """Inputs of the MILP, computed from a case."""

    case: Case
    sizes: pd.DataFrame       # index size_id: capacity_t, investment_eur, annual_capex_eur, opex_eur, area_m2
    fixed: pd.DataFrame       # index site_id, columns size_id: C^f_is (EUR/year)
    pairs: pd.DataFrame       # one row per allowed pair, with all terms of P2-P4
    demand: pd.Series         # index node_id: W_j

    @property
    def node_ids(self) -> list[str]:
        return list(self.demand.index)

    @property
    def site_ids(self) -> list[str]:
        return list(self.fixed.index)

    @property
    def size_ids(self) -> list[str]:
        return list(self.sizes.index)

    def size_table(self, rent_eur_m2_month: float | None = None) -> pd.DataFrame:
        """Fixed cost per size with one rent value (default: the config rent)."""
        cfg = self.case.config
        rho = float(cfg["rent_eur_m2_month"] if rent_eur_m2_month is None else rent_eur_m2_month)
        return size_table(self.sizes, rho)


def size_costs(case: Case) -> pd.DataFrame:
    """Investment and annual cost terms per size (P1 without rent), in base-year prices.

    Needs only config (discount_rate, base_price_year), sizes, capex and the price index.
    """
    idx = case.index()
    r = float(case.config["discount_rate"])
    capex = case.capex.copy()
    capex["capex_base"] = idx.to_base(capex["capex_eur"], capex["price_year"])
    capex["crf"] = [crf(r, n) for n in capex["life_years"]]
    capex["annual"] = capex["capex_base"] * capex["crf"]
    grouped = capex.groupby("size_id", sort=False)
    sizes = case.sizes.set_index("size_id")
    out = pd.DataFrame({
        "capacity_t": sizes["capacity_t"].astype(float),
        "investment_eur": grouped["capex_base"].sum().reindex(sizes.index),
        "annual_capex_eur": grouped["annual"].sum().reindex(sizes.index),
        "opex_eur": idx.to_base(sizes["opex_eur_year"], sizes["price_year"]),
        "area_m2": sizes["area_m2"].astype(float),
    })
    out.index.name = "size_id"
    return out


def size_table(sizes: pd.DataFrame, rent_eur_m2_month: float) -> pd.DataFrame:
    """Fixed cost C^f_s and cost per tonne per size for one rent value."""
    t = sizes.copy()
    t["rent_eur"] = 12.0 * t["area_m2"] * float(rent_eur_m2_month)
    t["Cf_eur"] = t["annual_capex_eur"] + t["opex_eur"] + t["rent_eur"]
    t["eur_per_t"] = t["Cf_eur"] / t["capacity_t"]
    return t


def prepare(case: Case) -> Prepared:
    """Every cost the solver needs, computed once per case (or scenario) before the MILP.

    The solver itself only sees two tables: the fixed cost C^f_is of every active site i and size s,
    and the assignment cost C^A_ij of every allowed pair (node j, site i). Everything is converted to
    base-year prices here, so the model has no knowledge of years, fuels or fares.
    """
    cfg = case.config
    idx = case.index()      # price index: amount * index(base year) / index(price year)

    # Sizes and fixed cost (P1) --------------------------------------------------
    # investment annuity (CRF per component) + operation per size; the rent depends on the site
    out_sizes = size_costs(case)

    sites = case.active_sites().set_index("site_id")
    rho = sites["rent_eur_m2_month"].astype(float)
    if cfg.get("rent_eur_m2_month") is not None:          # a site without its own rent takes the default
        rho = rho.fillna(float(cfg["rent_eur_m2_month"]))
    fixed = pd.DataFrame(
        {s: out_sizes.at[s, "annual_capex_eur"] + out_sizes.at[s, "opex_eur"]
            + 12.0 * out_sizes.at[s, "area_m2"] * rho for s in out_sizes.index},
        index=sites.index)
    fixed.index.name = "site_id"

    # Demand and trips (P2) -------------------------------------------------------
    nodes = case.nodes.set_index("node_id")
    W = nodes["demand_t"].astype(float)
    Q, Qmax = float(cfg["payload_t"]), float(cfg["payload_max_t"])
    T = W.map(lambda w: trips(w, Q))

    # Pairs (P3, P4) -----------------------------------------------------------------
    # only pairs listed in the road table exist: a pair that is not listed cannot be assigned
    road = case.road[case.road["site_id"].isin(sites.index) & case.road["node_id"].isin(W.index)].copy()
    road["tau"] = idx.to_base(road["toll_eur_oneway"], road["price_year"])
    # f_ij: sum of the one-way truck fares of the sea legs of the pair (0 without a ship)
    fare = pd.Series(0.0, index=pd.MultiIndex.from_frame(road[["node_id", "site_id"]]))
    if case.sea_paths is not None and case.sea_legs is not None and len(case.sea_paths):
        legs = case.sea_legs.set_index("leg_id")
        leg_fare = idx.to_base(legs["truck_fare_eur_oneway"], legs["price_year"])
        P = case.sea_paths.copy()
        P["fare"] = P["leg_id"].map(leg_fare)
        f = P.groupby(["node_id", "site_id"])["fare"].sum()
        fare = f.reindex(fare.index).fillna(0.0)
    road["f"] = fare.to_numpy()
    # "sea" marks pairs that use a ship: listed in sea_paths (a fare of 0 still counts as a ship)
    road["sea"] = (road["f"] > 0).astype(int)
    if case.sea_paths is not None and len(case.sea_paths):
        with_legs = set(zip(case.sea_paths["node_id"], case.sea_paths["site_id"]))
        road["sea"] = [int((n, s) in with_legs) for n, s in zip(road["node_id"], road["site_id"])]

    gE, gL = float(cfg["fuel_empty_l_100km"]), float(cfg["fuel_full_l_100km"])
    CD, eD, cCO2 = float(cfg["diesel_eur_l"]), float(cfg["co2_kg_per_l"]), float(cfg["co2_eur_t"])
    road["W_t"] = road["node_id"].map(W)
    road["T_trips"] = road["node_id"].map(T).astype(int)
    road["d_km"] = road["distance_km"].astype(float)
    # P3: empty-truck litres for every trip both ways + extra litres for the load carried one way
    road["L_litres"] = road["d_km"] / 100.0 * (2.0 * road["T_trips"] * gE + (gL - gE) * road["W_t"] / Qmax)
    # P4: tolls and fares on every trip both ways + fuel and CO2 of all litres
    road["tolls_fares_eur"] = 2.0 * road["T_trips"] * (road["tau"] + road["f"])
    road["fuel_co2_eur"] = road["L_litres"] * (CD + eD * cCO2 / 1000.0)
    road["CA_eur"] = road["tolls_fares_eur"] + road["fuel_co2_eur"]
    pairs = road[["node_id", "site_id", "W_t", "T_trips", "d_km", "tau", "f", "sea",
                  "L_litres", "tolls_fares_eur", "fuel_co2_eur", "CA_eur"]].reset_index(drop=True)

    return Prepared(case=case, sizes=out_sizes, fixed=fixed, pairs=pairs, demand=W)
