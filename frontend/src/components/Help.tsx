import { ActionIcon, Group, Popover, Stack, Text } from "@mantine/core";

export interface HelpText {
  what: string;              // what the quantity is
  used: string;              // where the model or the report uses it
  formula?: string;          // the equation it enters, if any
}

/** Explanation of the single values of config.yaml (UI-F1). */
export const CONFIG_HELP: Record<string, HelpText> = {
  case: { what: "Free name of the case.", used: "Shown in the reports and written to run_meta.json. Not used in any calculation." },
  currency: { what: "ISO 4217 code of all money amounts of the case.", used: "Label only: the tool does not convert between currencies." },
  base_price_year: {
    what: "Year whose prices all results are expressed in.",
    used: "Every amount with its own price year (sizes, capex, road tolls, sea fares) is converted to this year with the price index.",
    formula: "value × index(base year) ÷ index(price year)",
  },
  p: {
    what: "Number of facilities to open. A range gives several values.",
    used: "Each p is a separate optimization with exactly p open sites. Comparing the results over p shows the best number of facilities.",
    formula: "Σ_i Σ_s x_is = p",
  },
  utilization: {
    what: "Share of the nominal capacity K_s that can actually be used, between 0 and 1.",
    used: "Capacity constraint (7): the demand assigned to a site may not exceed u × K_s. Also the check before solving: p × u × max K ≥ total demand.",
    formula: "Σ_j W_j y_ij ≤ u · Σ_s K_s x_is",
  },
  rent_eur_m2_month: {
    what: "Monthly rent per m² of land or building, used for every site without a rent of its own.",
    used: "Rent part of the annual fixed cost of a facility (P1), with the area A_s of the size.",
    formula: "C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i",
  },
  discount_rate: {
    what: "Real discount rate (interest) for annualizing investment.",
    used: "Turns each investment component into an equal annual cost with the capital recovery factor, inside the fixed cost (P1).",
    formula: "CRF(r, N) = r (1 + r)^N ÷ ((1 + r)^N − 1)",
  },
  budget_eur: {
    what: "Optional upper limit on the total investment of the solution.",
    used: "Constraint (9), only when a limit is set. Every report shows the investment of the solution either way.",
    formula: "Σ_i Σ_s Σ_m C^EQ_sm · x_is ≤ B",
  },
  payload_t: {
    what: "Average load carried per trip (tonnes).",
    used: "Counts the trips of each demand node (P2). Trips multiply tolls, fares and empty-truck fuel.",
    formula: "T_j = ⌈W_j ÷ Q⌉",
  },
  payload_max_t: {
    what: "Maximum net payload of the truck (tonnes).",
    used: "Scales the extra fuel for the load in the litres formula (P3): carrying Q^max uses the full-load consumption.",
    formula: "L_ij = d_ij ÷ 100 · [2 · T_j · g^E + (g^L − g^E) · W_j ÷ Q^max]",
  },
  fuel_empty_l_100km: {
    what: "Fuel use of the empty truck (litres per 100 km).",
    used: "Litres of every trip, both ways (P3).",
    formula: "L_ij = d_ij ÷ 100 · [2 · T_j · g^E + (g^L − g^E) · W_j ÷ Q^max]",
  },
  fuel_full_l_100km: {
    what: "Fuel use of the truck at maximum payload (litres per 100 km).",
    used: "The difference g^L − g^E is the extra fuel for the load (P3).",
    formula: "L_ij = d_ij ÷ 100 · [2 · T_j · g^E + (g^L − g^E) · W_j ÷ Q^max]",
  },
  diesel_eur_l: {
    what: "Price of diesel per litre in base-year prices, without taxes that are refunded to the carrier.",
    used: "Fuel cost of the assignment cost (P4).",
    formula: "C^A_ij = 2 · T_j · (τ_ij + f_ij) + L_ij · (C^D + e^D · c_CO2 ÷ 1000)",
  },
  co2_kg_per_l: {
    what: "Kilograms of CO₂ emitted per litre of diesel (about 2.64).",
    used: "Turns litres into emissions in the assignment cost (P4).",
    formula: "C^A_ij = 2 · T_j · (τ_ij + f_ij) + L_ij · (C^D + e^D · c_CO2 ÷ 1000)",
  },
  co2_eur_t: {
    what: "Price of one tonne of CO₂. 0 means no emission cost.",
    used: "Emission cost of the assignment cost (P4).",
    formula: "C^A_ij = 2 · T_j · (τ_ij + f_ij) + L_ij · (C^D + e^D · c_CO2 ÷ 1000)",
  },
  recovery_rate: {
    what: "Share of the collected material that is finally recovered.",
    used: "Reporting only: the Solution screen shows recovered tonnes = η × total demand. It does not change the optimization.",
  },
};

/** Small (i) button that opens the explanation of a quantity. */
export function HelpButton({ help, title }: { help: HelpText | string; title: string }) {
  const h = typeof help === "string" ? { what: help, used: "" } : help;
  return (
    <Popover width={360} position="bottom-start" withArrow shadow="md">
      <Popover.Target>
        <ActionIcon size="xs" radius="xl" variant="light" aria-label={`explain ${title}`}>i</ActionIcon>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap={6}>
          <Text size="sm" fw={600}>{title}</Text>
          <Text size="xs"><b>What it is.</b> {h.what}</Text>
          {h.used && <Text size="xs"><b>Where it is used.</b> {h.used}</Text>}
          {h.formula && <Text size="xs" ff="monospace" c="dimmed">{h.formula}</Text>}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Explanation of the columns of the input tables. */
export const COLUMN_HELP: Partial<Record<string, Record<string, HelpText>>> = {
  nodes: {
    node_id: { what: "Unique code of the demand node (e.g. N01). An empty id is filled in on saving.",
               used: "Links the node with its rows in road.csv and sea_paths.csv and names it in the results." },
    name: { what: "Name of the place.", used: "Maps, tables and reports only. Not used in any calculation." },
    region: { what: "Region or other group of the node (optional).", used: "Colour of the node on the maps. Not used in any calculation." },
    lat: { what: "Latitude in decimal degrees (WGS84), e.g. 40.6401.",
           used: "Position on the maps and the check of road distance against the straight line. Costs use the distances of the Road network." },
    lon: { what: "Longitude in decimal degrees (WGS84), e.g. 22.9444.",
           used: "Position on the maps and the check of road distance against the straight line. Costs use the distances of the Road network." },
    demand_t: { what: "Annual quantity to be collected at the node, W_j, in tonnes per year.",
                used: "Single assignment: all of W_j goes to one site. Enters the capacity constraint (7), the trips (P2) and the litres (P3).",
                formula: "T_j = ⌈W_j ÷ Q⌉;  Σ_j W_j y_ij ≤ u · Σ_s K_s x_is" },
  },
  sites: {
    site_id: { what: "Unique code of the candidate site (e.g. S01). An empty id is filled in on saving.",
               used: "Links the site with its rows in road.csv and sea_paths.csv and names it in the results." },
    name: { what: "Name of the place (e.g. an industrial area).", used: "Maps, tables and reports only." },
    lat: { what: "Latitude in decimal degrees (WGS84).", used: "Position on the maps and the straight-line check of the road distances." },
    lon: { what: "Longitude in decimal degrees (WGS84).", used: "Position on the maps and the straight-line check of the road distances." },
    rent_eur_m2_month: { what: "Rent of this site per m² and month (optional). Empty = the default rent of Settings.",
                         used: "Rent part of the annual fixed cost of a facility at this site (P1).",
                         formula: "C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i" },
    active: { what: "Ticked (1 or empty in the file) = the site takes part; unticked (0) = left out without deleting it.",
              used: "Unticked sites are not offered to the model, do not count for the largest p and are hidden on the map." },
  },
  ports: {
    port_id: { what: "Code of the port, as used in the sea legs (port_a, port_b), e.g. PIR.", used: "Links the legs with the port." },
    name: { what: "Name of the port.", used: "Map labels only." },
    lat: { what: "Latitude of the port in decimal degrees (WGS84).", used: "Map only: routes with a ship stop here." },
    lon: { what: "Longitude of the port in decimal degrees (WGS84).", used: "Map only: routes with a ship stop here." },
  },
  price_index: {
    year: { what: "Calendar year of the index value (e.g. 2018).", used: "Matched with the price_year of the money amounts; each price year in use must have a row." },
    index: { what: "Value of the index in that year, on any scale (e.g. 2025 = 100).",
             used: "Only ratios are used: amount × index(base year) ÷ index(price year).",
             formula: "factor = index(base year) ÷ index(price year)" },
  },
  sea_legs: {
    leg_id: { what: "Code of one sea crossing between two ports (e.g. L_HER). An empty id is filled in on saving.",
              used: "The sea paths list the legs of each pair by this code." },
    port_a: { what: "Code of one port of the leg (the name is shown next to it). The direction does not matter.",
              used: "Map: the leg is drawn between the ports of the ports table. Not used in any cost." },
    port_b: { what: "Code of the other port of the leg.", used: "Map only, as port_a." },
    truck_fare_eur_oneway: { what: "Ferry fare of the leg one way for the loaded vehicle of the case, in the price year of the fares.",
                             used: "Sum over the legs of a pair = f_ij, paid both ways on every trip in the assignment cost (P4); converted to the base price year.",
                             formula: "f_ij = Σ_legs fare · C^A_ij = 2 T_j (τ_ij + f_ij) + L_ij (C^D + e^D c_CO2 ÷ 1000)" },
  },
  sea_paths: {
    node_id: { what: "Demand node of a pair that uses a ship (name shown next to the code).", used: "Must exist in the demand nodes and the pair in the Road network." },
    site_id: { what: "Candidate site of the pair (name shown next to the code).", used: "Must exist in the candidate sites." },
    leg_id: { what: "One leg of the pair (its ports shown next to the code). A pair with two legs has two rows, in travel order.",
              used: "The fares of all legs of the pair add up to f_ij (P4). Road distance and toll of the pair are the road parts only." },
  },
  road: {
    node_id: { what: "Demand node of the pair.", used: "Must exist in the demand nodes." },
    site_id: { what: "Candidate site of the pair.", used: "Must exist in the candidate sites. A pair not listed is not allowed in the model." },
    distance_km: { what: "Road distance d_ij one way, in km. For a pair with a ship: the road parts only.",
                   used: "Fuel litres (P3) and through them the fuel and CO₂ cost of the assignment (P4).",
                   formula: "L_ij = d_ij ÷ 100 · [2 T_j g^E + (g^L − g^E) W_j ÷ Q^max]" },
    toll_eur_oneway: { what: "Toll τ_ij one way for the vehicle of the case, in the price year above the table.",
                       used: "Paid on every trip, both ways, in the assignment cost (P4).",
                       formula: "C^A_ij = 2 T_j (τ_ij + f_ij) + L_ij (C^D + e^D c_CO2 ÷ 1000)" },
  },
  sizes: {
    size_id: { what: "Code of the facility size (e.g. Z25).", used: "Links the size with its investments and names it in the results." },
    capacity_t: { what: "Annual capacity K_s of the size, in tonnes per year.",
                  used: "Capacity constraint (7): the demand assigned to a site may not exceed u · K_s of the size opened there.",
                  formula: "Σ_j W_j y_ij ≤ u · Σ_s K_s x_is" },
    opex_eur_year: { what: "Annual operating cost C^OP_s of the size (staff, energy, maintenance), in the price year above the table.",
                     used: "Operating part of the annual fixed cost (P1), converted to the base price year.",
                     formula: "C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i" },
    area_m2: { what: "Area A_s that a facility of this size needs, in m².",
               used: "Rent part of the annual fixed cost: 12 · A_s · ρ_i, with ρ_i the rent of the site (or the default rent).",
               formula: "rent per year = 12 · A_s · ρ_i" },
  },
};

/** One example row per table, for the downloadable templates. */
export const TEMPLATE_EXAMPLE: Record<string, (string | number)[]> = {
  nodes: ["N01", "Example town", "Example region", 40.6401, 22.9444, 1500],
  sites: ["S01", "Example industrial area", 40.7012, 22.8507, 4.5, 1],
  sizes: ["Z25", 25000, 450000, 8000, 2025],
  capex: ["Z25", "processing_equipment", 1200000, 15, 2025],
  road: ["N01", "S01", 25.4, 3.2, 2025],
  sea_legs: ["L01", "P01", "P02", 180, 2025],
  sea_paths: ["N01", "S01", "L01"],
  ports: ["P01", "Example port", 37.9420, 23.6460],
  price_index: [2025, 100],
  scenarios: ["SC01", "diesel_eur_l", 1.5, "diesel +20%", 1],
};

/** Download a CSV with the columns of a table and one example row. */
export function downloadTemplate(table: string, columns: string[]) {
  const q = (v: string | number) => (typeof v === "string" && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
  const ex = TEMPLATE_EXAMPLE[table] ?? [];
  const body = `${columns.join(",")}\n${columns.map((_, k) => (ex[k] === undefined ? "" : q(ex[k]))).join(",")}\n`;
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${table}_template.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Section heading with an explanation button. */
export function HelpTitle({ title, help, size = "sm" }: { title: string; help: HelpText | string; size?: "xs" | "sm" }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Text size={size} fw={500}>{title}</Text>
      <HelpButton title={title} help={help} />
    </Group>
  );
}
