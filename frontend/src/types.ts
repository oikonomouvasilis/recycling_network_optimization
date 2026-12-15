// Shapes of the data exchanged with the server: case tables, checks, run plans, runs and solutions.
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

export interface RunBody {
  case: string;
  scenarios: string | string[];
  p?: number[] | null;
  budget?: number | null | "config";
}

export interface RunPlan {
  total: number;
  to_solve: number;
  items: { scenario: string; description: string; p: number; cause: string }[];
}

export interface RunMeta {
  id: string;
  case: string;
  params: { scenarios: string | string[]; p: number[] | null; budget: unknown; time_limit: number };
  status: "queued" | "running" | "done" | "cancelled" | "error";
  error: string | null;
  summary: string | null;
  solved: number;
  created?: string;
  version?: string;
}

export interface SummaryRow {
  scenario: string;
  description: string;
  p: number;
  status: string;
  cause: string | null;
  total_eur: number | null;
  fixed_eur: number | null;
  tolls_fares_eur: number | null;
  fuel_co2_eur: number | null;
  investment_eur: number | null;
  budget_eur: number | null;
  open_sites: string | null;
  stability: number | null;
  same_layout: boolean | null;
  changed_assignments: number | null;
  gap: number | null;
  seconds: number | null;
  verified?: boolean | null;
  lp_bound_eur?: number | null;
  lp_gap?: number | null;
  dual_bound_eur?: number | null;
  second_total_eur?: number | null;
  second_diff_pct?: number | null;
  second_open_sites?: string | null;
  folder: string;
}

export interface SolutionCheck { check: string; ok: boolean; detail: string }
export interface SecondBest { status: string; objective: number | null; open_sites: string; investment?: number;
                              diff_eur?: number; diff_pct?: number; gap?: number; verified?: boolean; cause?: string }

export interface Solution {
  scenario: string;
  description: string;
  p: number;
  status: string;
  cause: string;
  objective_eur: number | null;
  gap: number | null;
  seconds: number;
  budget_eur: number | null;
  investment_eur: number | null;
  costs: Record<string, number>;
  verified?: boolean | null;
  checks?: SolutionCheck[];
  dual_bound_eur?: number | null;
  lp_bound_eur?: number | null;
  lp_gap?: number | null;
  second_best?: SecondBest | null;
  open_sites: { site_id: string; size_id: string; capacity_t: number; inflow_t: number; fill: number; fixed_eur: number;
                investment_eur: number }[] | null;
  assignment: { node_id: string; site_id: string; W_t: number; d_km: number; sea: number; tolls_fares_eur: number;
                fuel_co2_eur: number; CA_eur: number; trips?: number }[] | null;
}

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
  scenarios: ["scenario_id", "parameter", "value", "description", "active"],
};

export const NUMERIC = new Set([
  "lat", "lon", "demand_t", "rent_eur_m2_month", "active", "capacity_t", "opex_eur_year", "area_m2",
  "price_year", "capex_eur", "life_years", "distance_km", "toll_eur_oneway", "truck_fare_eur_oneway",
  "year", "index",
]);

/** Download of road geometry from an OSRM server (map only). */
export interface OsrmJob {
  state: "idle" | "running" | "done" | "cancelled" | "error";
  done?: number; total?: number; failed?: number; lines?: number | null; error?: string | null;
}
