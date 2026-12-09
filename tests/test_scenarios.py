import pandas as pd
import pytest

from recycling_network_optimization.io import save_case, load_case
from recycling_network_optimization.scenarios import (
    BASE, ScenarioError, apply_scenario, describe, scenario_ids,
)


def test_base_is_copy(toy):
    c = apply_scenario(toy, BASE)
    c.nodes.loc[0, "demand_t"] = 0
    assert toy.nodes.loc[0, "demand_t"] == 3000


def test_config_and_multipliers(toy):
    assert scenario_ids(toy) == ["T1", "T2", "T3"]
    assert apply_scenario(toy, "T1").config["diesel_eur_l"] == 2.0
    assert (apply_scenario(toy, "T2").nodes.demand_t == toy.nodes.demand_t * 1.5).all()
    assert (apply_scenario(toy, "T3").road.toll_eur_oneway == toy.road.toll_eur_oneway * 2).all()
    assert describe(toy, "T2") == "demand +50%"


def test_life_budget_and_file(tmp_path, toy):
    save_case(toy, tmp_path)
    (tmp_path / "scenarios").mkdir()
    toy.road.assign(distance_km=toy.road.distance_km + 10).to_csv(tmp_path / "scenarios" / "road_alt.csv", index=False)
    pd.DataFrame({"scenario_id": ["X", "X", "Y"],
                  "parameter": ["capex_life_years:works", "budget_eur", "file:road"],
                  "value": ["40", "5000000", "road_alt.csv"],
                  "description": ["", "", ""]}).to_csv(tmp_path / "scenarios.csv", index=False)
    case = load_case(tmp_path)
    x = apply_scenario(case, "X")
    assert (x.capex.loc[x.capex.component == "works", "life_years"] == 40).all()
    assert x.config["budget_eur"] == 5_000_000
    y = apply_scenario(case, "Y")
    assert (y.road.distance_km == case.road.distance_km + 10).all()


def test_unknown(toy):
    with pytest.raises(ScenarioError):
        apply_scenario(toy, "NOPE")
