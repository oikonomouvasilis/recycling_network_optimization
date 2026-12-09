"""Checks specific to the Greek case (T1 case-specific part, T2, T3).

Tolerances (decision DATA-KEEP, 09/12/2026): the input CSV files round demand to
2 decimals and capex to whole euros, while the reference tables were computed in
the workbook from unrounded values. Terms that involve no rounded input are
compared at 1e-12; C^A_ij at 1e-6 (T2) and C^f_s at 1e-7 (T3). The rounded
inputs themselves: demand within 1e-5, investment within 1e-6.
"""
import pandas as pd
import pytest

from recycling_network_optimization.io import validate
from recycling_network_optimization.prep import prepare

CRETE = {"ΗΡΑΚΛΕΙΟ", "ΧΑΝΙΑ", "ΡΕΘΥΜΝΟ"}
ISLANDS = CRETE | {"ΚΕΡΚΥΡΑ", "ΖΑΚΥΝΘΟΣ", "ΜΥΤΙΛΗΝΗ", "ΧΙΟΣ", "ΡΟΔΟΣ", "ΚΩΣ"}


@pytest.fixture(scope="module")
def prep(greece):
    return prepare(greece)


# ---------------------------------------------------------------- T1
def test_t1_generic_rules_pass(greece):
    rep = validate(greece)
    assert rep.ok, rep.to_markdown()


def test_t1_counts(greece):
    assert len(greece.nodes) == 39 and greece.nodes["node_id"].is_unique
    assert len(greece.sites) == 28 and greece.sites["site_id"].is_unique


def test_t1_all_pairs_listed(greece):
    pairs = set(zip(greece.road["node_id"], greece.road["site_id"]))
    assert len(greece.road) == 39 * 28
    assert pairs == {(a, b) for a in greece.nodes["node_id"] for b in greece.sites["site_id"]}


def test_t1_total_demand(greece):
    assert abs(greece.nodes["demand_t"].sum() - 176559.45) < 0.1


def test_t1_index_base_100_and_v30(greece):
    idx = dict(zip(greece.price_index["year"], greece.price_index["index"]))
    assert idx[greece.config["base_price_year"]] == 100
    assert abs(100 / idx[2012] - 1.1869) < 5e-4
    assert abs(100 / idx[2018] - 1.2042) < 5e-4
    assert abs(100 / idx[2026] - 0.962) < 5e-4


def test_t1_sizes_and_components(greece):
    assert sorted(greece.sizes["capacity_t"]) == [25000, 50000, 75000, 100000]
    assert (greece.capex.groupby("size_id").size() == 3).all()


def test_t1_scenarios(greece):
    assert greece.scenarios["scenario_id"].nunique() == 16


def test_t1_ship_exactly_where_needed(greece):
    nm = dict(zip(greece.nodes["node_id"], greece.nodes["name"]))
    sm = dict(zip(greece.sites["site_id"], greece.sites["name"]))
    ship = set(zip(greece.sea_paths["node_id"], greece.sea_paths["site_id"]))
    bad = [(nm[a], sm[b]) for a in nm for b in sm
           if ((nm[a] in ISLANDS and not (nm[a] in CRETE and sm[b] == "ΗΡΑΚΛΕΙΟ"))
               or (nm[a] not in ISLANDS and sm[b] == "ΗΡΑΚΛΕΙΟ")) != ((a, b) in ship)]
    assert not bad
    assert len(ship) == 279


def test_t1_infeasible_base_combinations(greece):
    # O14: with the base data every p in config is feasible by total capacity.
    assert "all p feasible" in validate(greece).by_id("capacity.feasible").detail


# ---------------------------------------------------------------- T2
@pytest.fixture(scope="module")
def ca(prep, root):
    ref = pd.read_csv(root / "reference" / "CA_ij_v4.csv", dtype={"node_id": str, "site_id": str})
    m = prep.pairs.merge(ref, on=["node_id", "site_id"], suffixes=("", "_ref"), validate="one_to_one")
    assert len(m) == 1092
    return m


def _rel(a: pd.Series, b: pd.Series) -> pd.Series:
    nz = b != 0
    return ((a - b).abs()[nz] / b.abs()[nz]).reindex(a.index, fill_value=0.0).where(nz, (a - b).abs())


@pytest.mark.parametrize("col,ref_col", [
    ("T_trips", "T_trips_ref"), ("d_km", "d_km_ref"), ("tau", "tau_2025"),
    ("f", "f_2025"), ("tolls_fares_eur", "tolls_fares_eur_ref"),
])
def test_t2_unrounded_terms_exact(ca, col, ref_col):
    assert _rel(ca[col], ca[ref_col]).max() < 1e-12


def test_t2_demand_input_rounding(ca):
    # W_j is the rounded input itself (2 decimals): the only source of the differences below
    assert _rel(ca["W_t"], ca["W_t_ref"]).max() < 1e-5


@pytest.mark.parametrize("col,ref_col", [
    ("L_litres", "L_litres_ref"), ("fuel_co2_eur", "fuel_co2_eur_ref"), ("CA_eur", "CA_eur_ref"),
])
def test_t2_assignment_cost(ca, col, ref_col):
    assert _rel(ca[col], ca[ref_col]).max() < 1e-6


# ---------------------------------------------------------------- T3
def test_t3_fixed_cost(prep, root):
    ref = pd.read_csv(root / "reference" / "Cf_s_v4.csv").set_index("size_id")
    t = prep.size_table()
    assert list(t.index) == list(ref.index)
    # capex inputs are rounded to whole euros: investment and its annuity within 1e-6
    for col, ref_col in [("investment_eur", "capex_2025_eur"), ("annual_capex_eur", "annual_capex_eur")]:
        assert ((t[col] - ref[ref_col]).abs() / ref[ref_col]).max() < 1e-6, col
    for col, ref_col in [("Cf_eur", "Cf_eur"), ("eur_per_t", "eur_per_t")]:
        assert ((t[col] - ref[ref_col]).abs() / ref[ref_col]).max() < 1e-7, col
    for col in ("opex_eur", "rent_eur"):
        assert ((t[col] - ref[col]).abs()).max() < 1e-9, col


def test_t3_site_fixed_cost_uses_config_rent(prep):
    # every Greek site has an empty rent, so all rows equal the size table
    t = prep.size_table()
    for s in prep.size_ids:
        assert (prep.fixed[s] - t.at[s, "Cf_eur"]).abs().max() < 1e-6
