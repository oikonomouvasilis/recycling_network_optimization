export type Row = Record<string, string | number | null>;

export type TableName =
  | "nodes" | "sites" | "sizes" | "capex" | "road"
  | "sea_legs" | "sea_paths" | "ports" | "price_index" | "scenarios";

export interface CaseData {
  name: string;
  config: Record<string, unknown>;
  tables: Partial<Record<TableName, Row[] | null>>;
  routes: unknown;
}

export interface Check {
  id: string;
  name: string;
  ok: boolean;
  detail: string;
  level: "error" | "warning" | "info";
}

export interface Validation {
  ok: boolean;
  checks: Check[];
}

export interface FilePreview {
  sheets: string[] | null;
  columns: string[];
  decimal: string;
  n_rows: number;
  rows: Row[];
}

export interface SizePreview {
  ok: boolean;
  problems: string[];
  sizes: { size_id: string; capacity_t: number; investment_eur: number; annual_capex_eur: number; opex_eur: number;
           area_m2: number; rent_eur: number; Cf_eur: number; eur_per_t: number }[];
  base_price_year?: number;
  rent_eur_m2_month?: number | null;
}

export interface LineFeature {
  type: "Feature";
  properties: Record<string, string | number | boolean | null>;
  geometry: { type: "LineString"; coordinates: number[][] };
}

export interface Lines { type: "FeatureCollection"; features: LineFeature[] }

export const COLUMNS: Record<TableName, string[]> = {
  nodes: ["node_id", "name", "region", "lat", "lon", "demand_t"],
  sites: ["site_id", "name", "lat", "lon", "rent_eur_m2_month", "active"],
  sizes: ["size_id", "capacity_t", "opex_eur_year", "area_m2", "price_year"],
  capex: ["size_id", "component", "capex_eur", "life_years", "price_year"],
  road: ["node_id", "site_id", "distance_km", "toll_eur_oneway", "price_year"],
  sea_legs: ["leg_id", "port_a", "port_b", "truck_fare_eur_oneway", "price_year"],
  sea_paths: ["node_id", "site_id", "leg_id"],
  ports: ["port_id", "name", "lat", "lon"],
  price_index: ["year", "index"],
  scenarios: ["scenario_id", "parameter", "value", "description"],
};

export const NUMERIC = new Set([
  "lat", "lon", "demand_t", "rent_eur_m2_month", "active", "capacity_t", "opex_eur_year", "area_m2",
  "price_year", "capex_eur", "life_years", "distance_km", "toll_eur_oneway", "truck_fare_eur_oneway",
  "year", "index",
]);
