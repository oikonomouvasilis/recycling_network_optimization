"""Sensitivity scenarios: changes to the base case (input schema v1.3).

Each row of ``scenarios.csv`` changes one parameter; rows with the same
``scenario_id`` apply together. Parameters:

- a ``config.yaml`` key: new value
- ``demand_multiplier``: alias of ``multiplier:nodes.demand_t``
- ``sea_fare_multiplier``: alias of ``multiplier:sea_legs.truck_fare_eur_oneway``
- ``capex_life_years:<component>``: life of one capex component
- ``multiplier:<table>.<column>``: factor on a whole numeric column
- ``file:<table>``: replace a table with a file of the ``scenarios/`` folder
"""

from __future__ import annotations

import yaml

from .io import NUMERIC, SCENARIO_ALIASES, Case, CaseError, _typed, read_table

BASE = "BASE"


class ScenarioError(CaseError):
    pass


def scenario_ids(case: Case, active_only: bool = False) -> list[str]:
    """Scenario ids in file order; with ``active_only``, without those that have a row with ``active`` = 0."""
    if case.scenarios is None:
        return []
    ids = list(dict.fromkeys(case.scenarios["scenario_id"]))
    if active_only and "active" in case.scenarios.columns:
        off = set(case.scenarios.loc[case.scenarios["active"].fillna(1) == 0, "scenario_id"])
        ids = [s for s in ids if s not in off]
    return ids


def describe(case: Case, scenario_id: str) -> str:
    """Label of a scenario: its descriptions, or 'parameter = value' when it has none."""
    if scenario_id == BASE:
        return "base case"
    rows = case.scenarios[case.scenarios["scenario_id"] == scenario_id]
    if "description" in rows.columns:
        text = "; ".join(d for d in rows["description"] if str(d).strip())
        if text:
            return text
    return "; ".join(f"{p} = {v}" for p, v in zip(rows["parameter"], rows["value"]))


def _value(raw) -> object:
    """Value of a config change as YAML (so '0.85' is a number, '[2, 3]' a list, '' nothing)."""
    if isinstance(raw, str):
        return yaml.safe_load(raw) if raw.strip() else None
    return raw


def apply_change(case: Case, parameter: str, value) -> None:
    """Apply one change in place."""
    param = SCENARIO_ALIASES.get(parameter, parameter)     # e.g. demand_multiplier -> multiplier:nodes.demand_t
    # factor on a whole numeric column (demand, fares, distances, tolls, capex, opex, rents)
    if param.startswith("multiplier:"):
        table, col = param.split(":", 1)[1].split(".", 1)
        df = getattr(case, table, None)
        if df is None:
            raise ScenarioError(f"{parameter}: table {table} is not part of the case")
        if col not in NUMERIC.get(table, []) or col not in df.columns:
            raise ScenarioError(f"{parameter}: {table}.{col} is not a numeric column")
        df[col] = df[col].astype(float) * float(value)
    # life N_m of one investment component: changes its CRF in P1
    elif param.startswith("capex_life_years:"):
        comp = param.split(":", 1)[1]
        mask = case.capex["component"] == comp
        if not mask.any():
            raise ScenarioError(f"{parameter}: unknown component {comp}")
        case.capex.loc[mask, "life_years"] = float(value)
    # a whole table replaced by a file of the case's scenarios/ folder
    elif param.startswith("file:"):
        table = param.split(":", 1)[1]
        if case.path is None:
            raise ScenarioError(f"{parameter}: the case has no folder to read scenarios/ from")
        path = case.path / "scenarios" / str(value)
        if not path.exists():
            raise ScenarioError(f"{parameter}: file {path} not found")
        setattr(case, table, _typed(table, read_table(path)))
    # any other parameter is a key of config.yaml (diesel price, payload, discount rate, utilization, ...)
    else:
        case.config[param] = _value(value)


def apply_scenario(case: Case, scenario_id: str) -> Case:
    """Return a copy of ``case`` with every change of ``scenario_id`` applied."""
    out = case.copy()                                       # the changes never touch the base case
    if scenario_id == BASE:
        return out
    if case.scenarios is None:
        raise ScenarioError("the case has no scenarios")
    rows = case.scenarios[case.scenarios["scenario_id"] == scenario_id]
    if rows.empty:
        raise ScenarioError(f"unknown scenario {scenario_id}")
    for param, value in zip(rows["parameter"], rows["value"]):   # rows of one id apply together
        apply_change(out, param, value)
    return out
