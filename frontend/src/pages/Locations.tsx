import { Card, Grid, Group, Stack, Text, Title } from "@mantine/core";
import { useCallback, useMemo, useState } from "react";
import { DataTable } from "../components/DataTable";
import { ImportDialog } from "../components/ImportDialog";
import { MapView, type Layer } from "../components/MapView";
import { newId, TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import { COLUMNS, type Row } from "../types";

const n = (v: unknown) => (v === null || v === "" || v === undefined ? NaN : Number(v));
const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en", { maximumFractionDigits: d }) : "—");

/** Demand nodes (UI-F2) and candidate sites (UI-F3): table on the left, map on the right. */
export function LocationsPage({ layer }: { layer: Layer }) {
  const { data, setTable, replaceScenarios } = useCase();
  const [altOpen, setAltOpen] = useState(false);
  const nodes = useMemo(() => data?.tables.nodes ?? [], [data]);
  const sites = useMemo(() => data?.tables.sites ?? [], [data]);
  const rows = layer === "nodes" ? nodes : sites;
  const cfg = data?.config ?? {};

  const onMove = useCallback((l: Layer, k: number, lat: number, lon: number) => {
    const src = l === "nodes" ? nodes : sites;
    setTable(l, src.map((r, j) => (j === k ? { ...r, lat, lon } : r)));
  }, [nodes, sites, setTable]);

  const onAdd = useCallback((l: Layer, lat: number, lon: number) => {
    const src = l === "nodes" ? nodes : sites;
    const blank: Row = Object.fromEntries(COLUMNS[l].map((c) => [c, null]));
    setTable(l, [...src, { ...blank, lat, lon, ...(l === "sites" ? { active: 1 } : {}) }]);
  }, [nodes, sites, setTable]);

  if (!data) return null;

  const totalW = nodes.reduce((s, r) => s + (Number.isFinite(n(r.demand_t)) ? n(r.demand_t) : 0), 0);
  const biggest = nodes.reduce<Row | null>((b, r) => (!b || n(r.demand_t) > n(b.demand_t) ? r : b), null);
  const active = sites.filter((r) => r.active !== 0).length;
  const ownRent = sites.filter((r) => r.rent_eur_m2_month !== null && r.rent_eur_m2_month !== "").length;
  const maxP = Array.isArray(cfg.p) ? Math.max(...(cfg.p as number[])) : n(cfg.p);
  const baseRent = n(cfg.rent_eur_m2_month);

  const scenarioFileAdded = (file: string) => {
    const all = data.tables.scenarios ?? [];
    replaceScenarios(() => false, [{ scenario_id: newId(all, `file_${layer}`), parameter: `file:${layer}`, value: file,
                                     description: `alternative ${layer} (${file})` }]);
  };

  return (
    <Stack>
      <Title order={3}>{layer === "nodes" ? "Demand nodes" : "Candidate sites"}</Title>
      <Text size="sm" c="dimmed">
        {layer === "nodes"
          ? "Collection points with annual demand. Coordinates in decimal degrees (WGS84). An empty id is filled in on saving."
          : "Places where a facility can open. Empty rent = the default rent of Settings. Set active = 0 to leave a site out without deleting it."}
      </Text>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <DataTable table={layer} height={520}
                     columnLabels={{ demand_t: "demand_t (t/year)", rent_eur_m2_month: "rent (/m²/month)", active: "active (1/0)" }} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <MapView nodes={nodes} sites={sites} editable={layer} onMove={onMove} onAdd={onAdd} />
          <Group gap="xl" mt="xs">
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
          <TableSensitivity label="all demand" params={["demand_multiplier", "multiplier:nodes.demand_t"]} fileTable="nodes"
                            onUploadAlternative={() => setAltOpen(true)} />
        ) : (
          <TableSensitivity label="all rents (sites and default)" params={["multiplier:sites.rent_eur_m2_month"]} fileTable="sites"
                            extra={Number.isFinite(baseRent) ? (f) => [{ parameter: "rent_eur_m2_month", value: +(baseRent * f).toFixed(6) }] : undefined}
                            onUploadAlternative={() => setAltOpen(true)} />
        )}
      </Card>
      <ImportDialog table={layer} opened={altOpen} onClose={() => setAltOpen(false)} asScenario onScenarioFile={scenarioFileAdded} />
    </Stack>
  );
}
