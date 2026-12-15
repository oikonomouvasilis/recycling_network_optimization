import type { Row } from "./types";

/** Names and units of the single values of Settings, for the "changes" column. scale: shown value = stored × scale. */
const PARAM: Record<string, { label: string; unit?: string; scale?: number; money?: boolean }> = {
  diesel_eur_l: { label: "Diesel price", unit: "/l", money: true },
  co2_eur_t: { label: "CO₂ price", unit: "/t", money: true },
  co2_kg_per_l: { label: "CO₂ per litre diesel", unit: "kg/l" },
  payload_t: { label: "Payload per trip", unit: "t" },
  payload_max_t: { label: "Maximum net payload", unit: "t" },
  fuel_empty_l_100km: { label: "Fuel use, empty", unit: "l/100 km" },
  fuel_full_l_100km: { label: "Fuel use, full", unit: "l/100 km" },
  discount_rate: { label: "Discount rate", unit: "%", scale: 100 },
  utilization: { label: "Capacity utilization", unit: "%", scale: 100 },
  rent_eur_m2_month: { label: "Rent, default for sites", unit: "/m²/month", money: true },
  budget_eur: { label: "Investment limit", money: true },
};
const TABLE_NAME: Record<string, string> = { nodes: "demand nodes", sites: "candidate sites", sizes: "facility sizes", capex: "investments",
  road: "road network", sea_legs: "sea legs", sea_paths: "sea paths", ports: "ports", price_index: "price index" };

const pct = (from: number, to: number) => {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return "";
  const d = (to / from - 1) * 100;
  return ` (${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toLocaleString("en", { maximumFractionDigits: 1 })}%)`;
};

/** Readable text of one scenario row: name of the parameter, base value → new value, change in %. */
export function describeChange(param: string, raw: unknown, data: { config: Record<string, unknown>; tables: Partial<Record<string, Row[] | null>> }): string {
  const v = Number(raw);
  const cur = String(data.config.currency ?? "EUR");
  const n = (x: number, d = 4) => x.toLocaleString("en", { maximumFractionDigits: d });
  const factor = (what: string) => `${what} × ${n(v)}${pct(1, v)}`;
  if (param === "demand_multiplier") return factor("Demand of all nodes");
  if (param === "sea_fare_multiplier") return factor("All sea fares");
  if (param.startsWith("multiplier:")) {
    const [tbl, col] = param.slice(11).split(".");
    return factor(`Column ${col} of ${TABLE_NAME[tbl] ?? tbl}`);
  }
  if (param.startsWith("capex_life_years:")) {
    const comp = param.slice(17);
    const lives = [...new Set((data.tables.capex ?? []).filter((r) => String(r.component) === comp).map((r) => Number(r.life_years)))];
    return `Life of ${comp.replace(/_/g, " ")}: ${lives.length === 1 ? `${n(lives[0])} → ` : ""}${n(v)} years${lives.length === 1 ? pct(lives[0], v) : ""}`;
  }
  if (param.startsWith("file:")) return `Alternative file of ${TABLE_NAME[param.slice(5)] ?? param.slice(5)}: ${String(raw)}`;
  const m = PARAM[param];
  if (!m) return `${param} = ${String(raw)}`;
  const base = Number(data.config[param]);
  const s = m.scale ?? 1;
  const unit = `${m.money ? cur : ""}${m.unit ?? ""}`;
  const show = (x: number) => `${n(x * s)}${unit ? (m.unit === "%" ? "%" : ` ${unit}`) : ""}`;
  return `${m.label}: ${Number.isFinite(base) ? `${n(base * s)} → ` : ""}${show(v)}${Number.isFinite(base) ? pct(base, v) : ""}`;
}

/** Text of a scenario in English for the results: its changes, without the code. BASE = "Base case".
 *  The changes come from the scenarios of the case; a scenario not found there keeps its stored description. */
export function scenarioText(id: string, data: { config: Record<string, unknown>; tables: Partial<Record<string, Row[] | null>> } | null,
                             fallback = ""): string {
  if (id === "BASE") return "Base case";
  const rows = (data?.tables.scenarios ?? []).filter((r) => String(r.scenario_id) === id);
  return rows.length && data ? rows.map((r) => describeChange(String(r.parameter), r.value, data)).join("; ") : fallback || id;
}

/** Layout of a solution with site names: "S05:Z75 S28:Z100" -> "ΘΕΣΣΑΛΟΝΙΚΗΣ Z75, ΑΣΠΡΟΠΥΡΓΟΣ Z100". */
export function layoutText(layout: string | null | undefined, data: { tables: Partial<Record<string, Row[] | null>> } | null): string {
  const names = new Map((data?.tables.sites ?? []).map((r) => [String(r.site_id), String(r.name ?? r.site_id)]));
  return (layout ?? "").split(" ").filter(Boolean)
    .map((x) => { const [id, z] = x.split(":"); return `${names.get(id) ?? id} ${z ?? ""}`.trim(); }).join(", ");
}
