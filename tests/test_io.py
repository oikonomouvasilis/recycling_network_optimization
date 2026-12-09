"""Generic rules of io (input schema v1.3) on the synthetic case."""
import pandas as pd
import pytest

from recycling_network_optimization.io import (
    CaseError, load_case, load_case_xlsx, read_matrix, read_table, road_from_matrices,
    save_case, sea_paths_from_matrix, validate,
)


def test_toy_valid(toy):
    rep = validate(toy)
    assert rep.ok, rep.to_markdown()
    assert "1 pairs not allowed" in rep.by_id("road.missing").detail


def test_empty_region_and_rent_allowed(toy):
    assert toy.nodes.loc[toy.nodes.node_id == "E", "region"].item() == ""
    assert toy.sites["rent_eur_m2_month"].isna().sum() == 2


def test_inactive_site_excluded(toy):
    toy.sites.loc[toy.sites.site_id == "S3", "active"] = 0
    assert list(toy.active_sites()["site_id"]) == ["S1", "S2"]
    assert validate(toy).ok


def test_duplicate_node_fails(toy):
    toy.nodes.loc[1, "node_id"] = "A"
    assert not validate(toy).by_id("ids.nodes").ok


def test_missing_column_fails(toy):
    toy.road = toy.road.drop(columns="toll_eur_oneway")
    rep = validate(toy)
    assert not rep.ok and not rep.by_id("schema.road").ok


def test_empty_required_cell_fails(toy):
    toy.sizes.loc[0, "area_m2"] = float("nan")
    assert not validate(toy).ok


def test_node_without_site_fails(toy):
    toy.road = toy.road[toy.road.node_id != "B"]
    assert not validate(toy).by_id("road.coverage").ok


def test_missing_price_year_fails(toy):
    toy.capex.loc[0, "price_year"] = 2019
    assert not validate(toy).by_id("prices.index").ok


def test_node_too_large_fails(toy):
    toy.nodes.loc[0, "demand_t"] = 20000
    assert not validate(toy).by_id("capacity.node_fits").ok


def test_infeasible_p_reported_not_error(toy):
    toy.nodes["demand_t"] *= 2   # 26,000 t > 1 x 15,000 t
    rep = validate(toy)
    assert rep.ok
    assert "p=1" in rep.by_id("capacity.feasible").detail


def test_unknown_scenario_parameter_fails(toy):
    toy.scenarios.loc[0, "parameter"] = "no_such_key"
    assert not validate(toy).by_id("scenarios.params").ok


def test_scenario_parameter_forms(toy):
    toy.scenarios = pd.DataFrame({
        "scenario_id": ["X", "X", "Y", "Z"],
        "parameter": ["multiplier:capex.capex_eur", "capex_life_years:works", "file:road", "sea_fare_multiplier"],
        "value": ["1.1", "25", "road_alt.csv", "2"], "description": ["", "", "", ""]})
    assert validate(toy).by_id("scenarios.params").ok


def test_missing_required_file(tmp_path, toy):
    save_case(toy, tmp_path)
    (tmp_path / "road.csv").unlink()
    with pytest.raises(CaseError):
        load_case(tmp_path)


def test_round_trip(tmp_path, toy):
    save_case(toy, tmp_path)
    back = load_case(tmp_path)
    for name in ("nodes", "sites", "sizes", "capex", "road", "sea_legs", "sea_paths", "ports", "price_index", "scenarios"):
        pd.testing.assert_frame_equal(getattr(back, name), getattr(toy, name), check_dtype=False)
    assert back.config["notes"] == toy.config["notes"]


def test_semicolon_csv_with_decimal_comma(tmp_path, toy):
    p = tmp_path / "nodes.csv"
    toy.nodes.to_csv(p, sep=";", decimal=",", index=False)
    df = read_table(p)
    assert df.attrs["decimal"] == ","
    save_case(toy, tmp_path / "case")
    toy.nodes.assign(demand_t=toy.nodes.demand_t + 0.25).to_csv(tmp_path / "case" / "nodes.csv",
                                                                 sep=";", decimal=",", index=False)
    back = load_case(tmp_path / "case")
    assert back.nodes["demand_t"].tolist() == (toy.nodes.demand_t + 0.25).tolist()


def test_xlsx_workbook(tmp_path, toy):
    path = tmp_path / "case.xlsx"
    with pd.ExcelWriter(path) as xw:
        cfg = {k: v for k, v in toy.config.items() if k != "notes"}
        pd.DataFrame({"key": list(cfg), "value": [str(v) if isinstance(v, list) else v for v in cfg.values()]}) \
            .to_excel(xw, sheet_name="config", index=False, header=False)
        for name in ("nodes", "sites", "sizes", "capex", "road", "sea_legs", "sea_paths", "price_index"):
            getattr(toy, name).to_excel(xw, sheet_name=name, index=False)
    case = load_case_xlsx(path)
    assert validate(case).ok
    assert case.config["p"] == [1, 2]
    assert len(case.road) == len(toy.road)


def test_road_and_sea_matrices(tmp_path, toy):
    dist = toy.road.pivot(index="node_id", columns="site_id", values="distance_km")
    toll = toy.road.pivot(index="node_id", columns="site_id", values="toll_eur_oneway")
    dist.to_csv(tmp_path / "d.csv", sep=";", decimal=",")
    toll.to_csv(tmp_path / "t.csv", sep=";", decimal=",")
    road = road_from_matrices(read_matrix(tmp_path / "d.csv"), read_matrix(tmp_path / "t.csv"), 2025)
    key = ["node_id", "site_id"]
    pd.testing.assert_frame_equal(road.sort_values(key).reset_index(drop=True),
                                  toy.road.sort_values(key).reset_index(drop=True), check_dtype=False)
    sea = pd.DataFrame({"S1": ["", "", "", "", "F1"], "S2": ["", "", "", "", "F1;"]}, index=list("ABCDE"))
    assert sea_paths_from_matrix(sea).values.tolist() == [["E", "S1", "F1"], ["E", "S2", "F1"]]


def test_road_matrix_needs_tolls(toy):
    dist = toy.road.pivot(index="node_id", columns="site_id", values="distance_km")
    with pytest.raises(CaseError):
        road_from_matrices(dist, None, 2025)


def test_straight_line_checks(toy):
    from recycling_network_optimization.io import straight_km
    d = straight_km(toy)
    assert len(d) == len(toy.road) and (d > 0).all()
    rep = validate(toy)
    assert rep.by_id("road.straight_min").ok and rep.by_id("road.straight_max").ok
    pair = toy.road.index[0]
    toy.road.loc[pair, "distance_km"] = 0.5 * d.iloc[0]          # shorter than the straight line
    assert not validate(toy).by_id("road.straight_min").ok
    toy.road.loc[pair, "distance_km"] = 4 * d.iloc[0]            # longer than 3 x straight line
    rep = validate(toy)
    assert rep.by_id("road.straight_min").ok and not rep.by_id("road.straight_max").ok
    assert rep.by_id("road.straight_max").level == "warning" and rep.ok


def test_straight_line_ignores_ship_pairs(greece):
    rep = validate(greece)
    assert rep.by_id("road.straight_min").ok          # Crete pairs are shorter by road, but use a ship
