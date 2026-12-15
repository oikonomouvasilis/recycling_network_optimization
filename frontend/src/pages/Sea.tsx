// Step 6 of 9 (optional): Sea transport.
// - sea_legs.csv: one-way truck fare of each ship leg and its price year
// - sea_paths.csv: the legs used by each node-site pair; their fares add up to f_ij, paid on every trip both ways (P4)
// - ports.csv: names and coordinates of the ports, for the maps only
// Ship fuel and emissions are not part of the model.
import { Alert, Button, Card, FileInput, Grid, Group, Modal, NumberInput, Stack, Text, Title } from "@mantine/core";
import { useMemo, useState } from "react";
import { api } from "../api";
import { ChecksBox } from "../components/Checks";
import { DataTable } from "../components/DataTable";
import { HelpButton, HelpTitle, type HelpText } from "../components/Help";
import { MapView, num, valid } from "../components/MapView";
import { RouteChooser, useRouteLines } from "../components/Routes";
import { TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import type { LineFeature, Lines, Row, TableName } from "../types";

function SeaMatrixImport({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { name, reload } = useCase();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!name || !file) return;
    setBusy(true); setError(null);
    try { await api.importSeaMatrix(name, file); await reload(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal opened={opened} onClose={onClose} title="Import sea paths as a node × site table" size="lg">
      <Stack>
        <Text size="sm">Node ids in the first column, site ids in the first row. Each cell lists the legs of the pair in order,
          separated by “;” (e.g. L1;L2). An empty cell = no ship. The sea paths table is replaced.</Text>
        <FileInput label="Table (CSV or XLSX)" accept=".csv,.txt,.xlsx" value={file} onChange={setFile} />
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button onClick={run} loading={busy} disabled={!file}>Import</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function Optional({ table, label, help, children }: { table: TableName; label: string; help: HelpText; children: React.ReactNode }) {
  const { data, setTable } = useCase();
  const present = data?.tables[table] != null;
  return (
    <Card withBorder padding="sm">
      <Group justify="space-between" mb="xs">
        <HelpTitle title={label} help={help} />
        {present
          ? <Button size="compact-xs" variant="subtle" color="red" onClick={() => setTable(table, null)}>Remove table</Button>
          : <Button size="compact-xs" variant="light" onClick={() => setTable(table, [])}>Add table</Button>}
      </Group>
      {present ? children : <Text size="sm" c="dimmed">Not used in this case.</Text>}
    </Card>
  );
}

/** Sea transport (UI-F6, optional): ports, legs with fares, and the legs of each node–site pair. */
export function SeaPage() {
  const { data, setTable } = useCase();
  const [matrixOpen, setMatrixOpen] = useState(false);
  const nodes = useMemo(() => data?.tables.nodes ?? [], [data]);
  const sites = useMemo(() => data?.tables.sites ?? [], [data]);
  const ports = useMemo(() => data?.tables.ports ?? null, [data]);
  const legs = useMemo(() => data?.tables.sea_legs ?? [], [data]);
  const paths = useMemo(() => data?.tables.sea_paths ?? [], [data]);

  // map: all legs, or the routes with a ship of the chosen nodes and sites (road parts + legs), as on Road network
  const [selNodes, setSelNodes] = useState<string[]>([]);
  const [selSites, setSelSites] = useState<string[]>([]);
  const route = useRouteLines(selNodes, selSites, true);
  const chosen = selNodes.length + selSites.length > 0;
  const portAt = useMemo(() => new Map((ports ?? []).filter(valid).map((r) => [String(r.port_id), r])), [ports]);
  const allLegs = useMemo<Lines>(() => ({ type: "FeatureCollection", features: legs.flatMap((L): LineFeature[] => {
    const a = portAt.get(String(L.port_a)), b = portAt.get(String(L.port_b));
    const label = `Leg ${L.leg_id}: ${a?.name ?? L.port_a} – ${b?.name ?? L.port_b}\nFare one way: ${L.truck_fare_eur_oneway ?? "—"} (${L.price_year ?? "no year"})`;
    return a && b ? [{ type: "Feature", properties: { dashed: true, color: "#1c7ed6", width: 2.5, label },
                       geometry: { type: "LineString", coordinates: [[num(a.lon), num(a.lat)], [num(b.lon), num(b.lat)]] } }] : [];
  }) }), [legs, portAt]);
  const regions = useMemo(() => [...new Set(nodes.map((r) => String(r.region ?? "")))].sort(), [nodes]);

  // names next to the codes in the tables
  const nameOf = (rows: Row[] | null, key: string) => {
    const m = new Map((rows ?? []).map((r) => [String(r[key]), String(r.name ?? "")]));
    return (v: unknown) => (m.get(String(v)) ? `${m.get(String(v))} (${v})` : undefined);
  };
  const portName = useMemo(() => nameOf(ports, "port_id"), [ports]);
  const nodeName = useMemo(() => nameOf(nodes, "node_id"), [nodes]);
  const siteName = useMemo(() => nameOf(sites, "site_id"), [sites]);
  const legName = useMemo(() => {
    const m = new Map(legs.map((L) => [String(L.leg_id), `${portAt.get(String(L.port_a))?.name ?? L.port_a} – ${portAt.get(String(L.port_b))?.name ?? L.port_b}`]));
    return (v: unknown) => (m.has(String(v)) ? `${v} (${m.get(String(v))})` : undefined);
  }, [legs, portAt]);

  if (!data) return null;
  const legYears = [...new Set(legs.map((r) => r.price_year).filter((y) => y != null && y !== ""))];
  const pairCount = new Set(paths.map((r) => `${r.node_id}\u0000${r.site_id}`)).size;
  const multi = pairCount ? paths.length - pairCount : 0;

  return (
    <Stack>
      <Title order={3}>Sea transport</Title>
      <Text size="sm" c="dimmed">Optional. A pair that uses ships pays the fares of its legs in both directions of every trip
        (f = sum of the leg fares, one way). Ship emissions are not included. Ports are only used to draw the legs on the map.
        Without sea transport every pair is by road only.</Text>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Stack>
            <Optional table="sea_legs" label="Sea legs" help={{
              what: "One row per sea crossing between two ports, with its ferry fare one way for the loaded vehicle of the case. Ports are shown by name next to their code.",
              used: "The fares of the legs of a pair (Sea paths) add up to f_ij, paid both ways on every trip (P4). Ship fuel and emissions are not included.",
              formula: "C^A_ij = 2 T_j (τ_ij + f_ij) + L_ij (C^D + e^D c_CO2 ÷ 1000)" }}>
              <Group align="flex-end" mb="xs">
                <NumberInput size="xs" w={170} label={<Group gap={4} wrap="nowrap">Price year of fares<HelpButton title="Price year of fares" help={{
                               what: "Year of the prices of the fares in the table (one year for all legs).",
                               used: "The fares are converted to the base price year of Settings with the Price index (screen 7).",
                               formula: "value × index(base year) ÷ index(price year)" }} /></Group>} allowDecimal={false}
                             value={legYears.length === 1 ? Number(legYears[0]) : ""} placeholder={legYears.length > 1 ? "mixed" : "year"}
                             onChange={(v) => setTable("sea_legs", legs.map((r) => ({ ...r, price_year: v === "" ? null : Number(v) })))} />
                <Text size="xs" c="dimmed">Fare one way for the vehicle of the case.</Text>
              </Group>
              <DataTable table="sea_legs" height={200} columns={["leg_id", "port_a", "port_b", "truck_fare_eur_oneway"]}
                         fill={{ price_year: legYears.length === 1 ? legYears[0] : null }}
                         columnLabels={{ truck_fare_eur_oneway: "fare (one way)" }} display={{ port_a: portName, port_b: portName }} />
            </Optional>
            <Optional table="sea_paths" label="Sea paths (legs of each pair)" help={{
              what: "The node–site pairs that use a ship and their legs: one row per pair and leg, in travel order. Names are shown next to the codes. A pair that is not listed goes by road only.",
              used: "f_ij = sum of the fares of the legs of the pair (P4). The import of a node × site table lists the legs of each pair in a cell (e.g. L1;L2)." }}>
              <DataTable table="sea_paths" height={240} display={{ node_id: nodeName, site_id: siteName, leg_id: legName }}
                         toolbar={<Button size="xs" variant="light" onClick={() => setMatrixOpen(true)}>Import node × site table…</Button>} />
              <Text size="xs" c="dimmed" mt={4}>{pairCount} pairs with a ship{multi ? `, ${multi} extra legs in multi-leg paths` : ""}. One row per pair and leg, in travel order.</Text>
            </Optional>
            <Optional table="ports" label="Ports (map only)" help={{
              what: "One row per port: the code used in the sea legs, a name and its coordinates. The same table opens from Ports… on Road network.",
              used: "Maps only: the legs are drawn between the ports and the routes with a ship stop there. Not used in any cost." }}>
              <DataTable table="ports" height={180} />
            </Optional>
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <HelpTitle title="Sea transport on the map" help={{
            what: "Without a choice: all sea legs (dashed blue) between their ports; hover a leg for its ports and fare. With Choose routes: the routes with a ship of the chosen nodes and sites, by road to the port, by ship and by road to the site; hover a route for its start, end and road distance.",
            used: "Display only. Road parts follow the route geometry of Road network where it exists, else straight lines." }} />
          <MapView nodes={nodes} sites={sites} ports={chosen ? route.usedPorts : ports ?? undefined} lines={chosen ? route.lines : allLegs} height={560}
                   tools={<RouteChooser nodes={nodes} sites={sites} regions={regions} selNodes={selNodes} selSites={selSites}
                                        setSelNodes={setSelNodes} setSelSites={setSelSites} />}
                   legend={<Text size="xs" mt={4} c="dimmed">
                     {chosen ? `${route.lines.features.length} lines of routes with a ship · road green = short, red = long; ship dashed blue.`
                             : "All sea legs (dashed). Choose routes to show the routes with a ship of nodes and sites."}
                     {!ports?.length ? " No port coordinates: legs cannot be drawn." : ""}
                   </Text>} />
        </Grid.Col>
      </Grid>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder padding="sm">
            <HelpTitle title="Sensitivity" help={{
              what: "A factor on all sea fares, or an alternative file of sea legs.",
              used: "Each change you switch on becomes a scenario of the run (screen 8); the base case is not changed." }} />
            <TableSensitivity label="all sea fares" params={["sea_fare_multiplier", "multiplier:sea_legs.truck_fare_eur_oneway"]}
                              fileTable="sea_legs" />
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <ChecksBox prefixes={["schema.sea", "schema.ports", "empty.sea", "empty.ports", "sea."]} help={{
            what: "Checks of the saved case for sea transport: columns, every leg exists and is used, ports of the legs exist, multi-leg paths join.",
            used: "An error stops the run; a warning is shown but the run goes on (e.g. two legs of a pair that do not share a port, with road between them)." }} />
        </Grid.Col>
      </Grid>
      <SeaMatrixImport opened={matrixOpen} onClose={() => setMatrixOpen(false)} />
    </Stack>
  );
}
