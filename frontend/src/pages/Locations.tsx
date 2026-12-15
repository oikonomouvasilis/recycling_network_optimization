// Steps 2 and 3 of 9: Demand nodes (nodes.csv) and Candidate sites (sites.csv), one page for both layers.
// - nodes: id, name, region, coordinates and demand W_j (t/year) -> trips (P2), litres (P3), constraints (2), (5), (7)
// - sites: id, name, coordinates, an optional own rent rho_i and an optional active flag (0 = not a candidate) -> fixed cost C^f_is (P1);
//   each site opens with at most one size (3)
// The table is edited on the left, the points are shown on the map on the right. Factors on all demand or all rents
// are sensitivity scenarios (TableSensitivity).
import { Card, Grid, Group, Stack, Text, Title } from "@mantine/core";
import { useCallback, useMemo } from "react";
import { DataTable } from "../components/DataTable";
import { MapView, type Layer } from "../components/MapView";
import { TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import { HelpButton, HelpTitle } from "../components/Help";
import type { Row } from "../types";

const n = (v: unknown) => (v === null || v === "" || v === undefined ? NaN : Number(v));
const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en", { maximumFractionDigits: d }) : "—");

/** Demand nodes (UI-F2) and candidate sites (UI-F3): table on the left, map on the right. */
export function LocationsPage({ layer }: { layer: Layer }) {
  const { data, setTable } = useCase();
  const nodes = useMemo(() => data?.tables.nodes ?? [], [data]);
  const sites = useMemo(() => data?.tables.sites ?? [], [data]);
  const rows = layer === "nodes" ? nodes : sites;
  const cfg = data?.config ?? {};

  const onMove = useCallback((l: Layer, k: number, lat: number, lon: number) => {
    const src = l === "nodes" ? nodes : sites;
    setTable(l, src.map((r, j) => (j === k ? { ...r, lat, lon } : r)));
  }, [nodes, sites, setTable]);


  if (!data) return null;

  const totalW = nodes.reduce((s, r) => s + (Number.isFinite(n(r.demand_t)) ? n(r.demand_t) : 0), 0);
  const biggest = nodes.reduce<Row | null>((b, r) => (!b || n(r.demand_t) > n(b.demand_t) ? r : b), null);
  const active = sites.filter((r) => r.active !== 0).length;
  const ownRent = sites.filter((r) => r.rent_eur_m2_month !== null && r.rent_eur_m2_month !== "").length;
  const maxP = Array.isArray(cfg.p) ? Math.max(...(cfg.p as number[])) : n(cfg.p);
  const baseRent = n(cfg.rent_eur_m2_month);


  return (
    <Stack>
      <Title order={3}>{layer === "nodes" ? "Demand nodes" : "Candidate sites"}</Title>
      <Text size="sm" c="dimmed">
        {layer === "nodes"
          ? "Collection points with annual demand. Coordinates in decimal degrees (WGS84). An empty id is filled in on saving."
          : "Places where a facility can open. An empty rent takes the default rent of Settings (shown in grey). Untick active to leave a site out of the model and the map without deleting it."}
      </Text>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <HelpTitle title={layer === "nodes" ? "Table of demand nodes" : "Table of candidate sites"} help={{
            what: layer === "nodes" ? "One row per collection point: id, name, region, coordinates and annual demand."
                                    : "One row per place where a facility can open: id, name, coordinates, own rent and active flag.",
            used: "Saved as " + (layer === "nodes" ? "nodes.csv" : "sites.csv") + " of the case. Type, paste from a spreadsheet, or import a file (download the template for the columns)." }} />
          <DataTable table={layer} height={520}
                     columnLabels={{ demand_t: "demand_t (t/year)", rent_eur_m2_month: "rent (/m²/month)", active: "active" }}
                     placeholders={Number.isFinite(baseRent) ? { rent_eur_m2_month: `${fmt(baseRent, 2)} (Settings)` } : undefined} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <HelpTitle title="Map" help={{
            what: "Bins = demand nodes (area ~ annual demand, colour = region). Factories = active candidate sites; inactive sites are not shown. Tick or untick regions, single points or sites under the map to show or hide them (display only).",
            used: (layer === "nodes" ? "Drag a bin to correct its coordinates; the table follows. "
                                     : "Factories stay at the coordinates of the table and cannot be moved on the map; change them in the table. ")
                  + "Hover for details. The map does not change costs: distances come from the Road network." }} />
          <MapView nodes={nodes} sites={sites} editable={layer === "nodes" ? "nodes" : null} onMove={onMove} />
          <Group gap="xl" mt="xs">
            <HelpButton title="Summary" help={{ what: layer === "nodes" ? "Count of nodes, total annual demand and the largest node." : "Count of sites, active sites, sites with own rent, and the largest p against the active sites.",
                                                used: layer === "nodes" ? "Total demand is checked against p × u × max K before solving (constraint 7)." : "The largest p may not exceed the number of active sites." }} />
            {layer === "nodes" ? (
              <>
                <Text size="sm">{rows.length} nodes</Text>
                <Text size="sm">total demand {fmt(totalW)} t/year</Text>
                <Text size="sm">largest {biggest ? `${biggest.name ?? biggest.node_id} (${fmt(n(biggest.demand_t))} t)` : "—"}</Text>
              </>
            ) : (
              <>
                <Text size="sm">{rows.length} sites, {active} active</Text>
                <Text size="sm">{ownRent} with own rent</Text>
                <Text size="sm" c={Number.isFinite(maxP) && active < maxP ? "red" : undefined}>
                  largest p = {fmt(maxP)}{Number.isFinite(maxP) && active < maxP ? " — more than active sites" : ""}
                </Text>
              </>
            )}
          </Group>
        </Grid.Col>
      </Grid>
      <Card withBorder padding="sm" maw={720}>
        {layer === "nodes" ? (
          <TableSensitivity label="all demand" params={["demand_multiplier", "multiplier:nodes.demand_t"]} fileTable="nodes" />
        ) : (
          <TableSensitivity label="all rents (sites and default)" params={["multiplier:sites.rent_eur_m2_month"]} fileTable="sites"
                            extra={Number.isFinite(baseRent) ? (f) => [{ parameter: "rent_eur_m2_month", value: +(baseRent * f).toFixed(6) }] : undefined}
/>
        )}
      </Card>
    </Stack>
  );
}
