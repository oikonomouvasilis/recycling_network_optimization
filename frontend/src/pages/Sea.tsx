import { Alert, Button, Card, FileInput, Grid, Group, Modal, NumberInput, Stack, Text, Title } from "@mantine/core";
import { useCallback, useMemo, useState } from "react";
import { api } from "../api";
import { ChecksBox } from "../components/Checks";
import { DataTable } from "../components/DataTable";
import { MapView, num, valid, type Layer } from "../components/MapView";
import { TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import type { LineFeature, Lines, TableName } from "../types";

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

function Optional({ table, label, children }: { table: TableName; label: string; children: React.ReactNode }) {
  const { data, setTable } = useCase();
  const present = data?.tables[table] != null;
  return (
    <Card withBorder padding="sm">
      <Group justify="space-between" mb="xs">
        <Text fw={500}>{label}</Text>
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
  const [picked, setPicked] = useState<{ layer: Layer; index: number } | null>(null);
  const nodes = useMemo(() => data?.tables.nodes ?? [], [data]);
  const sites = useMemo(() => data?.tables.sites ?? [], [data]);
  const ports = useMemo(() => data?.tables.ports ?? null, [data]);
  const legs = useMemo(() => data?.tables.sea_legs ?? [], [data]);
  const paths = useMemo(() => data?.tables.sea_paths ?? [], [data]);

  const portAt = useMemo(() => new Map((ports ?? []).filter(valid).map((r) => [String(r.port_id), [num(r.lon), num(r.lat)]])), [ports]);
  const legLine = useCallback((leg: string, color: string): LineFeature | null => {
    const L = legs.find((x) => String(x.leg_id) === leg);
    const a = L && portAt.get(String(L.port_a));
    const b = L && portAt.get(String(L.port_b));
    return a && b ? { type: "Feature", properties: { dashed: true, color, width: 2.5 }, geometry: { type: "LineString", coordinates: [a, b] } } : null;
  }, [legs, portAt]);

  const lines = useMemo<Lines>(() => {
    const features: LineFeature[] = [];
    if (!picked) {
      for (const L of legs) { const f = legLine(String(L.leg_id), "#1c7ed6"); if (f) features.push(f); }
      return { type: "FeatureCollection", features };
    }
    const key = picked.layer === "nodes" ? String(nodes[picked.index]?.node_id) : String(sites[picked.index]?.site_id);
    const field = picked.layer === "nodes" ? "node_id" : "site_id";
    const pairs = new Map<string, string[]>();
    for (const r of paths) {
      if (String(r[field]) !== key) continue;
      const k = `${r.node_id}\u0000${r.site_id}`;
      pairs.set(k, [...(pairs.get(k) ?? []), String(r.leg_id)]);
    }
    for (const [k, ls] of pairs) {
      const [nid, sid] = k.split("\u0000");
      const n = nodes.find((r) => String(r.node_id) === nid);
      const s = sites.find((r) => String(r.site_id) === sid);
      const drawn = ls.map((l) => legLine(l, "#1c7ed6")).filter((f): f is LineFeature => f !== null);
      features.push(...drawn);
      if (n && s && valid(n) && valid(s)) {
        features.push({ type: "Feature", properties: { dashed: drawn.length === 0, color: drawn.length ? "#868e96" : "#1c7ed6", width: drawn.length ? 1 : 2.5 },
                        geometry: { type: "LineString", coordinates: [[num(n.lon), num(n.lat)], [num(s.lon), num(s.lat)]] } });
      }
    }
    return { type: "FeatureCollection", features };
  }, [picked, legs, paths, nodes, sites, legLine]);

  const onPick = useCallback((layer: Layer, index: number) =>
    setPicked((p) => (p && p.layer === layer && p.index === index ? null : { layer, index })), []);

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
            <Optional table="sea_legs" label="Sea legs">
              <Group align="flex-end" mb="xs">
                <NumberInput size="xs" w={170} label="Price year of fares" allowDecimal={false}
                             value={legYears.length === 1 ? Number(legYears[0]) : ""} placeholder={legYears.length > 1 ? "mixed" : "year"}
                             onChange={(v) => setTable("sea_legs", legs.map((r) => ({ ...r, price_year: v === "" ? null : Number(v) })))} />
                <Text size="xs" c="dimmed">Fare one way for the vehicle of the case.</Text>
              </Group>
              <DataTable table="sea_legs" height={200} columns={["leg_id", "port_a", "port_b", "truck_fare_eur_oneway"]}
                         fill={{ price_year: legYears.length === 1 ? legYears[0] : null }}
                         columnLabels={{ truck_fare_eur_oneway: "fare (one way)" }} />
            </Optional>
            <Optional table="sea_paths" label="Sea paths (legs of each pair)">
              <DataTable table="sea_paths" height={240}
                         toolbar={<Button size="xs" variant="light" onClick={() => setMatrixOpen(true)}>Import node × site table…</Button>} />
              <Text size="xs" c="dimmed" mt={4}>{pairCount} pairs with a ship{multi ? `, ${multi} extra legs in multi-leg paths` : ""}. One row per pair and leg, in travel order.</Text>
            </Optional>
            <Optional table="ports" label="Ports (map only)">
              <DataTable table="ports" height={180} />
            </Optional>
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <MapView nodes={nodes} sites={sites} ports={ports ?? undefined} lines={lines} onPick={onPick} picked={picked} height={560}
                   legend={<Text size="xs" mt={4} c="dimmed">
                     {picked ? "Sea pairs of the selected point: legs dashed blue; without port coordinates a dashed straight line."
                             : "Legs between ports (dashed). Click a node or a site to show its pairs with a ship."}
                     {!ports?.length ? " No port coordinates: legs cannot be drawn." : ""}
                   </Text>} />
        </Grid.Col>
      </Grid>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder padding="sm">
            <TableSensitivity label="all sea fares" params={["sea_fare_multiplier", "multiplier:sea_legs.truck_fare_eur_oneway"]}
                              fileTable="sea_legs" />
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <ChecksBox prefixes={["schema.sea", "schema.ports", "empty.sea", "empty.ports", "sea."]} />
        </Grid.Col>
      </Grid>
      <SeaMatrixImport opened={matrixOpen} onClose={() => setMatrixOpen(false)} />
    </Stack>
  );
}
