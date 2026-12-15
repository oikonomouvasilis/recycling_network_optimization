"""Read, write and validate a case folder (input schema v1.3).

A case is a folder with CSV files and a ``config.yaml``. Reading also accepts
CSV files written by spreadsheet programs with ``;`` as separator and ``,`` as
decimal mark, XLSX workbooks, and node-by-site matrices for road data and sea
paths. Writing always produces the canonical form.
"""

from __future__ import annotations

import copy
import json
import math
from dataclasses import dataclass, field
from pathlib import Path
from collections.abc import Iterable

import numpy as np
import pandas as pd
import yaml

from .prices import PriceIndex, PriceIndexError

# --------------------------------------------------------------------------- schema

COLUMNS: dict[str, list[str]] = {
    "nodes": ["node_id", "name", "region", "lat", "lon", "demand_t"],
    "sites": ["site_id", "name", "lat", "lon", "rent_eur_m2_month"],
    "sizes": ["size_id", "capacity_t", "opex_eur_year", "area_m2", "price_year"],
    "capex": ["size_id", "component", "capex_eur", "life_years", "price_year"],
    "road": ["node_id", "site_id", "distance_km", "toll_eur_oneway", "price_year"],
    "sea_legs": ["leg_id", "port_a", "port_b", "truck_fare_eur_oneway", "price_year"],
    "sea_paths": ["node_id", "site_id", "leg_id"],
    "ports": ["port_id", "name", "lat", "lon"],
    "price_index": ["year", "index"],
    "scenarios": ["scenario_id", "parameter", "value"],
}
OPTIONAL_COLUMNS: dict[str, list[str]] = {
    "sites": ["active"],
    "scenarios": ["description", "active"],
}
REQUIRED_TABLES = ("nodes", "sites", "sizes", "capex", "road")
OPTIONAL_TABLES = ("sea_legs", "sea_paths", "ports", "price_index", "scenarios")

NUMERIC: dict[str, list[str]] = {
    "nodes": ["lat", "lon", "demand_t"],
    "sites": ["lat", "lon", "rent_eur_m2_month", "active"],
    "sizes": ["capacity_t", "opex_eur_year", "area_m2", "price_year"],
    "capex": ["capex_eur", "life_years", "price_year"],
    "road": ["distance_km", "toll_eur_oneway", "price_year"],
    "sea_legs": ["truck_fare_eur_oneway", "price_year"],
    "ports": ["lat", "lon"],
    "price_index": ["year", "index"],
    "scenarios": ["active"],
}
# Columns that may be left empty.
NULLABLE: dict[str, set[str]] = {
    "nodes": {"region"},
    "sites": {"rent_eur_m2_month", "active"},
    "scenarios": {"description", "active"},
}

CONFIG_REQUIRED = (
    "base_price_year", "currency", "p", "utilization", "payload_t", "payload_max_t",
    "fuel_empty_l_100km", "fuel_full_l_100km", "diesel_eur_l", "co2_kg_per_l",
    "co2_eur_t", "discount_rate",
)
CONFIG_OPTIONAL_DEFAULTS = {
    "case": None,
    "rent_eur_m2_month": None,
    "budget_eur": None,
    "recovery_rate": None,
    "price_index_file": "price_index.csv",
    "solver": "HiGHS",
    "notes": None,
}
SCENARIO_ALIASES = {
    "demand_multiplier": "multiplier:nodes.demand_t",
    "sea_fare_multiplier": "multiplier:sea_legs.truck_fare_eur_oneway",
}


class CaseError(ValueError):
    """Raised when a case cannot be read at all (missing file, unreadable table)."""


# --------------------------------------------------------------------------- case

@dataclass
class Case:
    """All inputs of one case, as read from a folder or built in memory."""

    config: dict
    nodes: pd.DataFrame
    sites: pd.DataFrame
    sizes: pd.DataFrame
    capex: pd.DataFrame
    road: pd.DataFrame
    sea_legs: pd.DataFrame | None = None
    sea_paths: pd.DataFrame | None = None
    ports: pd.DataFrame | None = None
    price_index: pd.DataFrame | None = None
    scenarios: pd.DataFrame | None = None
    routes: dict | None = None
    path: Path | None = None
    warnings: list[str] = field(default_factory=list)

    def copy(self) -> Case:
        """Deep copy; the route geometry (display only, never changed by scenarios) is shared, not copied."""
        return copy.deepcopy(self, {id(self.routes): self.routes})

    def active_sites(self) -> pd.DataFrame:
        """Sites that take part in the model (``active`` empty or non-zero)."""
        if "active" not in self.sites.columns:
            return self.sites
        act = self.sites["active"].fillna(1)
        return self.sites[act != 0]

    def index(self) -> PriceIndex:
        return PriceIndex(self.price_index, int(self.config["base_price_year"]))


# --------------------------------------------------------------------------- reading

def _sniff_csv(path: Path) -> tuple[str, str]:
    """Return (separator, decimal mark) of a CSV file."""
    with open(path, encoding="utf-8-sig") as f:
        head = f.readline()
    if head.count(";") > head.count(","):
        return ";", ","
    return ",", "."


def read_table(path: str | Path, sheet: str | int | None = None) -> pd.DataFrame:
    """Read a CSV or XLSX table as strings; numeric conversion happens later.

    CSV files may use ``,`` or ``;`` as separator. With ``;`` the decimal mark
    is taken to be ``,`` (spreadsheet export in many European locales).
    """
    path = Path(path)
    if path.suffix.lower() in (".xlsx", ".xlsm"):
        df = pd.read_excel(path, sheet_name=sheet if sheet is not None else 0, dtype=str)
        df = df.fillna("")
        df.attrs["decimal"] = "."
    else:
        sep, dec = _sniff_csv(path)
        df = pd.read_csv(path, sep=sep, dtype=str, keep_default_na=False, encoding="utf-8-sig")
        df.attrs["decimal"] = dec
    df.columns = [str(c).strip() for c in df.columns]
    return df


def _to_number(s: pd.Series, decimal: str) -> pd.Series:
    s = s.astype(str).str.strip()
    if decimal == ",":
        s = s.str.replace(".", "", regex=False).str.replace(",", ".", regex=False)
    s = s.replace({"": None, "nan": None, "None": None})
    return pd.to_numeric(s, errors="raise")


def _typed(name: str, df: pd.DataFrame) -> pd.DataFrame:
    """Convert the numeric columns of a table read with ``read_table``."""
    dec = df.attrs.get("decimal", ".")
    out = df.copy()
    for col in out.columns:
        if col in NUMERIC.get(name, []):
            try:
                out[col] = _to_number(out[col], dec)
            except (ValueError, TypeError) as exc:
                raise CaseError(f"{name}: column '{col}' is not numeric ({exc})") from exc
        else:
            out[col] = out[col].astype(str).replace({"nan": ""})
    out.attrs = {}
    return out


def load_config(path: str | Path) -> dict:
    """config.yaml with the defaults of the optional keys filled in."""
    with open(path, encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    for k, v in CONFIG_OPTIONAL_DEFAULTS.items():
        cfg.setdefault(k, v)
    return cfg


def load_case(folder: str | Path) -> Case:
    """Read a case folder in canonical form."""
    folder = Path(folder)
    if not (folder / "config.yaml").exists():
        raise CaseError(f"{folder}: config.yaml not found")
    # step 1: config.yaml (case parameters: payload, fuel, prices, discount rate, p, ...)
    cfg = load_config(folder / "config.yaml")
    # step 2: every table; a missing required table stops here, a missing optional one is None
    tables: dict[str, pd.DataFrame | None] = {}
    for name in REQUIRED_TABLES + OPTIONAL_TABLES:
        fname = cfg["price_index_file"] if name == "price_index" else f"{name}.csv"
        p = folder / fname
        if not p.exists():
            if name in REQUIRED_TABLES:
                raise CaseError(f"{folder}: required file {fname} not found")
            tables[name] = None
            continue
        tables[name] = _typed(name, read_table(p))         # numeric columns parsed, the rest kept as text
    # step 3: road geometry for the maps (never used by the model)
    routes = None
    if (folder / "routes.geojson").exists():
        with open(folder / "routes.geojson", encoding="utf-8") as f:
            routes = json.load(f)
    return Case(config=cfg, routes=routes, path=folder, **tables)  # type: ignore[arg-type]


def load_case_xlsx(path: str | Path) -> Case:
    """Read a case from one workbook: one sheet per table, plus a ``config``
    sheet with two columns (key, value). Sheet names are the table names."""
    path = Path(path)
    with pd.ExcelFile(path) as xf:
        sheets = xf.sheet_names
    if "config" not in sheets:
        raise CaseError(f"{path}: sheet 'config' not found")
    raw = pd.read_excel(path, sheet_name="config", header=None, dtype=object)
    cfg: dict = {}
    for key, value in raw.iloc[:, :2].itertuples(index=False):
        if pd.isna(key):
            continue
        cfg[str(key).strip()] = yaml.safe_load(str(value)) if isinstance(value, str) else (
            None if pd.isna(value) else value)
    for k, v in CONFIG_OPTIONAL_DEFAULTS.items():
        cfg.setdefault(k, v)
    tables: dict[str, pd.DataFrame | None] = {}
    for name in REQUIRED_TABLES + OPTIONAL_TABLES:
        if name not in sheets:
            if name in REQUIRED_TABLES:
                raise CaseError(f"{path}: required sheet '{name}' not found")
            tables[name] = None
            continue
        tables[name] = _typed(name, read_table(path, sheet=name))
    return Case(config=cfg, path=None, **tables)  # type: ignore[arg-type]


# --------------------------------------------------------------------------- import formats

def road_from_matrices(distance: pd.DataFrame, toll: pd.DataFrame | None,
                       price_year: int) -> pd.DataFrame:
    """Long ``road`` table from node-by-site matrices.

    ``distance`` and ``toll`` have node ids as index and site ids as columns.
    An empty distance cell means the pair is not allowed and is left out.
    A missing ``toll`` matrix is an error: tolls are given by the user (0 where none).
    """
    if toll is None:
        raise CaseError("road: a toll matrix is required (use 0 where there are no tolls)")
    rows = []
    for node in distance.index:
        for site in distance.columns:
            d = distance.at[node, site]
            if d is None or (isinstance(d, float) and math.isnan(d)) or str(d).strip() == "":
                continue
            t = toll.at[node, site]
            if t is None or (isinstance(t, float) and math.isnan(t)) or str(t).strip() == "":
                raise CaseError(f"road: toll missing for pair ({node}, {site})")
            rows.append((str(node), str(site), float(d), float(t), int(price_year)))
    return pd.DataFrame(rows, columns=COLUMNS["road"])


def sea_paths_from_matrix(matrix: pd.DataFrame, sep: str = ";") -> pd.DataFrame:
    """Long ``sea_paths`` table from a node-by-site matrix whose cells list leg ids."""
    rows = []
    for node in matrix.index:
        for site in matrix.columns:
            cell = matrix.at[node, site]
            if cell is None or (isinstance(cell, float) and math.isnan(cell)):
                continue
            for leg in str(cell).split(sep):
                leg = leg.strip()
                if leg:
                    rows.append((str(node), str(site), leg))
    return pd.DataFrame(rows, columns=COLUMNS["sea_paths"])


def read_matrix(path: str | Path, sheet: str | int | None = None) -> pd.DataFrame:
    """Read a node-by-site matrix (first column = node ids, header = site ids)."""
    df = read_table(path, sheet=sheet)
    dec = df.attrs.get("decimal", ".")
    df = df.set_index(df.columns[0])
    df.index = df.index.astype(str).str.strip()
    out = df.copy()
    for col in out.columns:
        try:
            out[col] = _to_number(out[col], dec)
        except (ValueError, TypeError):
            out[col] = out[col]
    return out


# --------------------------------------------------------------------------- writing

def save_case(case: Case, folder: str | Path) -> Path:
    """Write a case in canonical form (UTF-8, ``,`` separator, ``.`` decimal)."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    cfg = {k: v for k, v in case.config.items() if v is not None or k == "budget_eur"}
    with open(folder / "config.yaml", "w", encoding="utf-8") as f:
        yaml.safe_dump(cfg, f, allow_unicode=True, sort_keys=False)
    for name in REQUIRED_TABLES + OPTIONAL_TABLES:
        df = getattr(case, name)
        if df is None:
            continue
        fname = case.config.get("price_index_file", "price_index.csv") if name == "price_index" else f"{name}.csv"
        df.to_csv(folder / fname, index=False, lineterminator="\n")
    if case.routes is not None:
        with open(folder / "routes.geojson", "w", encoding="utf-8") as f:
            json.dump(case.routes, f, ensure_ascii=False)
    return folder


# --------------------------------------------------------------------------- validation

@dataclass
class Check:
    id: str
    name: str
    ok: bool
    detail: str = ""
    level: str = "error"  # "error", "warning" or "info"


@dataclass
class ValidationReport:
    checks: list[Check]

    @property
    def ok(self) -> bool:
        return all(c.ok for c in self.checks if c.level == "error")

    def failed(self, level: str = "error") -> list[Check]:
        return [c for c in self.checks if not c.ok and c.level == level]

    def by_id(self, check_id: str) -> Check:
        for c in self.checks:
            if c.id == check_id:
                return c
        raise KeyError(check_id)

    def to_markdown(self) -> str:
        lines = ["| id | check | level | result | detail |", "|---|---|---|---|---|"]
        for c in self.checks:
            lines.append(f"| {c.id} | {c.name} | {c.level} | {'PASS' if c.ok else 'FAIL'} | {c.detail} |")
        return "\n".join(lines)


def _blank(s: pd.Series) -> pd.Series:
    return s.isna() | (s.astype(str).str.strip() == "")


def _scenario_param_known(param: str, cfg: dict, case: Case) -> bool:
    param = SCENARIO_ALIASES.get(param, param)
    if param in cfg or param in CONFIG_REQUIRED or param in CONFIG_OPTIONAL_DEFAULTS:
        return True
    if param.startswith("capex_life_years:"):
        return param.split(":", 1)[1] in set(case.capex["component"])
    if param.startswith("multiplier:"):
        target = param.split(":", 1)[1]
        if "." not in target:
            return False
        table, col = target.split(".", 1)
        return col in NUMERIC.get(table, [])
    if param.startswith("file:"):
        return param.split(":", 1)[1] in COLUMNS
    return False


EARTH_RADIUS_KM = 6371.0088


def straight_km(case: Case) -> pd.Series | None:
    """Great-circle (haversine) distance of every road pair, indexed by (node_id, site_id)."""
    road = case.road
    if road is None or not len(road):
        return None
    n = case.nodes.drop_duplicates("node_id").set_index("node_id")[["lat", "lon"]]
    s = case.sites.drop_duplicates("site_id").set_index("site_id")[["lat", "lon"]]
    keep = road["node_id"].isin(n.index) & road["site_id"].isin(s.index)
    r = road[keep]
    lat1, lon1 = np.radians(n.loc[r["node_id"]].to_numpy()).T
    lat2, lon2 = np.radians(s.loc[r["site_id"]].to_numpy()).T
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    d = 2 * EARTH_RADIUS_KM * np.arcsin(np.sqrt(a))
    return pd.Series(d, index=pd.MultiIndex.from_arrays([r["node_id"], r["site_id"]]))


def validate(case: Case) -> ValidationReport:
    """Generic checks of input schema v1.3. Case-specific checks belong in tests."""
    out: list[Check] = []

    def add(cid: str, name: str, ok: bool, detail: str = "", level: str = "error") -> None:
        out.append(Check(cid, name, bool(ok), detail, level))

    cfg = case.config
    # Schema --------------------------------------------------------------
    for name in REQUIRED_TABLES + OPTIONAL_TABLES:
        df = getattr(case, name)
        if df is None:
            if name in REQUIRED_TABLES:
                add(f"schema.{name}", f"schema {name}", False, "missing")
            continue
        req = COLUMNS[name]
        missing = [c for c in req if c not in df.columns]
        extra = [c for c in df.columns if c not in req + OPTIONAL_COLUMNS.get(name, [])]
        detail = f"columns {list(df.columns)}"
        if extra:
            detail += f"; ignored {extra}"
        add(f"schema.{name}", f"schema {name}", not missing, detail if not missing else f"missing {missing}")
        for col in req:
            if col in df.columns and col not in NULLABLE.get(name, set()):
                n_blank = int(_blank(df[col]).sum())
                if n_blank:
                    add(f"empty.{name}.{col}", f"no empty values in {name}.{col}", False, f"{n_blank} empty")
    if not all(c.ok for c in out):
        return ValidationReport(out)  # later checks assume the schema holds

    missing_cfg = [k for k in CONFIG_REQUIRED if cfg.get(k) is None]
    add("config.keys", "config: required keys", not missing_cfg, f"missing {missing_cfg}" if missing_cfg else "—")
    if missing_cfg:
        return ValidationReport(out)

    nodes, sites, sizes, capex, road = case.nodes, case.active_sites(), case.sizes, case.capex, case.road
    nid, sid = list(nodes["node_id"]), list(sites["site_id"])
    all_sid = list(case.sites["site_id"])

    # Identifiers -----------------------------------------------------------
    add("ids.nodes", "node ids unique", len(nid) == len(set(nid)), f"{len(nid)} nodes")
    add("ids.sites", "site ids unique", len(all_sid) == len(set(all_sid)),
        f"{len(all_sid)} sites, {len(sid)} active")
    names = list(nodes["name"]) + list(case.sites["name"])
    add("names.trim", "names without leading/trailing spaces", all(n == n.strip() for n in names), "—")
    zid = list(sizes["size_id"])
    add("ids.sizes", "size ids unique", len(zid) == len(set(zid)), f"{len(zid)} sizes")

    # Coordinates and demand ------------------------------------------------
    lat = pd.concat([nodes["lat"], case.sites["lat"]])
    lon = pd.concat([nodes["lon"], case.sites["lon"]])
    add("coords.range", "coordinates within range",
        bool(lat.between(-90, 90).all() and lon.between(-180, 180).all()), "WGS84 decimal degrees")
    add("demand.positive", "demand positive", bool((nodes["demand_t"] > 0).all()),
        f"min {nodes['demand_t'].min():,.2f} t")

    # Road -----------------------------------------------------------------
    pairs = list(zip(road["node_id"], road["site_id"]))
    add("road.unique", "road: each pair at most once", len(pairs) == len(set(pairs)), f"{len(pairs)} rows")
    unknown = [p for p in pairs if p[0] not in set(nid) or p[1] not in set(all_sid)]
    add("road.known", "road: pairs refer to known nodes and sites", not unknown, f"unknown {unknown[:3]}" if unknown else "—")
    full = {(a, b) for a in nid for b in sid}
    missing_pairs = sorted(full - set(pairs))
    add("road.missing", "road: pairs not listed are not allowed", True,
        f"{len(missing_pairs)} pairs not allowed" + (f", e.g. {missing_pairs[:3]}" if missing_pairs else ""), "info")
    no_site = [n for n in nid if not any((n, s) in set(pairs) for s in sid)]
    add("road.coverage", "road: every node has at least one allowed site", not no_site,
        f"nodes without site {no_site[:5]}" if no_site else "—")
    add("road.distance", "road: distance > 0", bool((road["distance_km"] > 0).all()),
        f"min {road['distance_km'].min()} km, max {road['distance_km'].max()} km")
    add("road.toll", "road: tolls >= 0", bool((road["toll_eur_oneway"] >= 0).all()),
        f"mean {road['toll_eur_oneway'].mean():.2f}")
    straight = straight_km(case)
    if straight is not None:
        sea = set(zip(case.sea_paths["node_id"], case.sea_paths["site_id"])) if case.sea_paths is not None else set()
        ratio = road.set_index(["node_id", "site_id"])["distance_km"] / straight
        land = ratio[[p not in sea for p in ratio.index]]
        short = list(land[land < 1 - 1e-6].index)
        add("road.straight_min", "road: distance not shorter than straight line (pairs without ship)", not short,
            f"{len(short)} pairs" + (f", e.g. {short[:3]}" if short else ""))
        long = list(land[land > 3].index)
        add("road.straight_max", "road: distance at most 3 x straight line (pairs without ship)", not long,
            f"{len(long)} pairs" + (f", e.g. {long[:3]}" if long else ""), "warning")

    # Sea ------------------------------------------------------------------
    if case.sea_paths is not None and len(case.sea_paths):
        legs = set(case.sea_legs["leg_id"]) if case.sea_legs is not None else set()
        P = case.sea_paths
        add("sea.legs_exist", "sea_paths: every leg exists in sea_legs", bool(P["leg_id"].isin(legs).all()),
            f"{len(P)} rows, {len(legs)} legs")
        add("sea.pairs_in_road", "sea_paths: pairs exist in road",
            all(p in set(pairs) for p in zip(P["node_id"], P["site_id"])), "—")
        used = set(P["leg_id"])
        add("sea.legs_used", "every sea leg is used", used == legs, f"{len(used & legs)}/{len(legs)}", "warning")
        if case.sea_legs is not None:
            L = case.sea_legs.set_index("leg_id")
            broken = []
            for (n, s), grp in P.groupby(["node_id", "site_id"]):
                ids = [x for x in grp["leg_id"] if x in L.index]
                if len(ids) > 1:
                    ports = [{L.at[x, "port_a"], L.at[x, "port_b"]} for x in ids]
                    linked = all(any(ports[i] & ports[j] for j in range(len(ports)) if j != i) for i in range(len(ports)))
                    if not linked:
                        broken.append((n, s))
            add("sea.continuity", "multi-leg sea paths share ports", not broken,
                f"{len(broken)} paths" + (f", e.g. {broken[:3]}" if broken else ""), "warning")
    if case.sea_legs is not None and case.ports is not None:
        pid = set(case.ports["port_id"])
        miss = sorted({*case.sea_legs["port_a"], *case.sea_legs["port_b"]} - pid)
        add("sea.ports_known", "sea_legs ports exist in ports", not miss, f"missing {miss}" if miss else "—", "warning")

    # Prices ---------------------------------------------------------------
    years = set(sizes["price_year"]) | set(capex["price_year"]) | set(road["price_year"])
    if case.sea_legs is not None:
        years |= set(case.sea_legs["price_year"])
    years = {int(y) for y in years} | {int(cfg["base_price_year"])}
    idx = case.index()
    missing_years = sorted(y for y in years if not idx.has(y))
    add("prices.index", "every price year has an index value", not missing_years,
        f"price years {sorted(years)}" + (f"; missing {missing_years}" if missing_years else ""))

    # Sizes and capex ------------------------------------------------------
    comps = {z: set(g["component"]) for z, g in capex.groupby("size_id")}
    same = len({frozenset(c) for c in comps.values()}) == 1 and set(comps) == set(zid)
    add("capex.components", "capex: every size has the same components", same, f"{len(capex)} rows")
    lives = capex.groupby("component")["life_years"].nunique()
    add("capex.life", "capex: one life per component", bool((lives == 1).all()),
        ", ".join(f"{c}: {int(capex.loc[capex.component == c, 'life_years'].iloc[0])} y" for c in lives.index))
    add("sizes.positive", "sizes: capacity and area > 0, opex >= 0",
        bool((sizes["capacity_t"] > 0).all() and (sizes["area_m2"] > 0).all() and (sizes["opex_eur_year"] >= 0).all()),
        str(sorted(sizes["capacity_t"].tolist())))
    rent_missing = sites["rent_eur_m2_month"].isna() & (cfg.get("rent_eur_m2_month") is None)
    add("sites.rent", "rent defined for every active site", not bool(rent_missing.any()),
        f"{int(sites['rent_eur_m2_month'].notna().sum())} sites with own rent")

    # Capacity ------------------------------------------------------------
    u = float(cfg["utilization"])
    kmax = float(sizes["capacity_t"].max())
    wmax = float(nodes["demand_t"].max())
    add("capacity.node_fits", "every node fits the largest size (single assignment)", wmax <= kmax * u,
        f"largest node {wmax:,.0f} t, u*max K {kmax * u:,.0f} t")
    ps = cfg["p"] if isinstance(cfg["p"], list) else [cfg["p"]]
    add("config.p", "p between 1 and the number of active sites", all(1 <= int(p) <= len(sid) for p in ps),
        f"p = {ps}, {len(sid)} active sites")
    W = float(nodes["demand_t"].sum())
    infeasible = [f"p={p}: {int(p) * kmax * u:,.0f} < {W:,.0f} t" for p in ps if int(p) * kmax * u < W]
    add("capacity.feasible", "base case: p * u * max K >= total demand (O14)", True,
        "infeasible: " + "; ".join(infeasible) if infeasible else "all p feasible", "info")

    # Config and scenarios -----------------------------------------------------
    add("config.payload", "config: payload <= payload_max",
        float(cfg["payload_t"]) <= float(cfg["payload_max_t"]), f"{cfg['payload_t']} <= {cfg['payload_max_t']}")
    add("config.fuel", "config: fuel full >= fuel empty > 0",
        float(cfg["fuel_full_l_100km"]) >= float(cfg["fuel_empty_l_100km"]) > 0,
        f"{cfg['fuel_empty_l_100km']} / {cfg['fuel_full_l_100km']}")
    if case.scenarios is not None:
        bad = [p for p in case.scenarios["parameter"] if not _scenario_param_known(p, cfg, case)]
        add("scenarios.params", "scenario parameters recognised", not bad, f"unknown {bad}" if bad else
            f"{case.scenarios['scenario_id'].nunique()} scenarios")

    return ValidationReport(out)


def iter_price_years(case: Case) -> Iterable[int]:
    for name in ("sizes", "capex", "road", "sea_legs"):
        df = getattr(case, name)
        if df is not None:
            yield from (int(y) for y in df["price_year"])


__all__ = [
    "Case", "CaseError", "Check", "ValidationReport", "COLUMNS", "load_case", "load_case_xlsx",
    "load_config", "read_table", "read_matrix", "road_from_matrices", "sea_paths_from_matrix",
    "save_case", "validate", "PriceIndexError",
]
