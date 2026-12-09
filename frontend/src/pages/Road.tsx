import { Alert, Button, Card, FileInput, Grid, Group, Modal, NumberInput, Stack, Text, Title } from "@mantine/core";
import { useCallback, useMemo, useState } from "react";
import { api } from "../api";
import { Chart } from "../components/Chart";
import { ChecksBox } from "../components/Checks";
import { DataTable } from "../components/DataTable";
import { haversineKm, MapView, num, valid, type Layer } from "../components/MapView";
import { TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import type { LineFeature, Lines } from "../types";

const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en", { maximumFractionDigits: d }) : "—");

/** green (short) -> red (long) */
function ramp(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const h = 120 * (1 - x);
  return `hsl(${h}, 75%, 42%)`;
}

function MatrixImport({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { name, reload, data } = useCase();
  const [dist, setDist] = useState<File | null>(null);
  const [toll, setToll] = useState<File | null>(null);
  const [year, setYear] = useState<number | "">(Number(data?.config.base_price_year) || "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!name || !dist || !toll || year === "") return;
    setBusy(true); setError(null);
    try { await api.importRoadMatrix(name, dist, toll, Number(year)); await reload(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal opened={opened} onClose={onClose} title="Import node × site matrices" size="lg">
      <Stack>
        <Text size="sm">Two tables with node ids in the first column and site ids in the first row (CSV or XLSX).
          An empty distance cell means the pair is not allowed. The road table is replaced.</Text>
        <FileInput label="Distances (km, one way, road only)" accept=".csv,.txt,.xlsx" value={dist} onChange={setDist} />
        <FileInput label="Tolls (one way, for the vehicle of the case)" accept=".csv,.txt,.xlsx" value={toll} onChange={setToll} />
        <NumberInput label="Price year of the tolls" value={year} allowDecimal={false} onChange={(v) => setYear(v === "" ? "" : Number(v))} />
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button onClick={run} loading={busy} disabled={!dist || !toll || year === ""}>Import</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Road network (UI-F5): table of pairs, matrix import, map of the pairs of one node or site, quality heatmap. */
export function RoadPage() {
  const { name, data, setTable, reload } = useCase();
  const [matrixOpen, setMatrixOpen] = useState(false);
  const [picked, setPicked] = useState<{ layer: Layer; index: number } | null>(null);
  const [routesFile, setRoutesFile] = useState<File | null>(null);
  const [routesMsg, setRoutesMsg] = useState<string | null>(null);
  const nodes = useMemo(() => data?.tables.nodes ?? [], [data]);
  const sites = useMemo(() => data?.tables.sites ?? [], [data]);
  const road = useMemo(() => data?.tables.road ?? [], [data]);
  const sea = useMemo(() => new Set((data?.tables.sea_paths ?? []).map((r) => `${r.node_id}\u0000${r.site_id}`)), [data]);
  const routes = data?.routes as Lines | null | undefined;

  const nodeAt = useMemo(() => new Map(nodes.map((r) => [String(r.node_id), r])), [nodes]);
  const siteAt = useMemo(() => new Map(sites.map((r) => [String(r.site_id), r])), [sites]);
  const routeOf = useMemo(() => {
    const m = new Map<string, LineFeature>();
    for (const f of routes?.features ?? []) {
      if (f.geometry?.type === "LineString") m.set(`${f.properties?.node_id}\u0000${f.properties?.site_id}`, f);
    }
    return m;
  }, [routes]);

  const pairs = useMemo(() => road.map((r) => {
    const n = nodeAt.get(String(r.node_id));
    const s = siteAt.get(String(r.site_id));
    const straight = n && s && valid(n) && valid(s) ? haversineKm(num(n.lat), num(n.lon), num(s.lat), num(s.lon)) : NaN;
    return { r, n, s, d: num(r.distance_km), straight, ship: sea.has(`${r.node_id}\u0000${r.site_id}`) };
  }), [road, nodeAt, siteAt, sea]);

  const lines = useMemo<Lines>(() => {
    if (!picked) return { type: "FeatureCollection", features: [] };
    const key = picked.layer === "nodes" ? String(nodes[picked.index]?.node_id) : String(sites[picked.index]?.site_id);
    const mine = pairs.filter((p) => (picked.layer === "nodes" ? String(p.r.node_id) : String(p.r.site_id)) === key && p.n && p.s);
    const ds = mine.map((p) => p.d).filter(Number.isFinite);
    const lo = Math.min(...ds), hi = Math.max(...ds);
    return {
      type: "FeatureCollection",
      features: mine.map((p) => {
        const geo = routeOf.get(`${p.r.node_id}\u0000${p.r.site_id}`)?.geometry
          ?? { type: "LineString" as const, coordinates: [[num(p.n!.lon), num(p.n!.lat)], [num(p.s!.lon), num(p.s!.lat)]] };
        return { type: "Feature" as const, geometry: geo,
                 properties: { color: ramp(hi > lo ? (p.d - lo) / (hi - lo) : 0), dashed: p.ship, width: 2.5 } };
      }),
    };
  }, [picked, pairs, nodes, sites, routeOf]);

  const heat = useMemo(() => {
    const nid = nodes.map((r) => String(r.node_id));
    const sid = sites.map((r) => String(r.site_id));
    const cls = (q: number | null, ship: boolean) => (ship ? 4 : q === null ? 5 : q < 1 ? 0 : q < 1.5 ? 1 : q <= 3 ? 2 : 3);
    const cells = pairs.filter((p) => p.n && p.s).map((p) => {
      const q = Number.isFinite(p.straight) && p.straight > 0 ? +(p.d / p.straight).toFixed(3) : null;
      return [sid.indexOf(String(p.r.site_id)), nid.indexOf(String(p.r.node_id)), q, p.d, p.straight, p.ship ? 1 : 0, cls(q, p.ship)];
    });
    return {
      grid: { left: 60, right: 20, top: 10, bottom: 90 },
      tooltip: { formatter: (p: unknown) => {
        const [x, y, q, d, st, ship] = (p as { value: (number | null)[] }).value;
        return `${nid[y!]} → ${sid[x!]}<br/>road ${fmt(d!, 1)} km · straight ${fmt(st!, 1)} km<br/>ratio ${q ?? "—"}${ship ? " · ship" : ""}`;
      } },
      xAxis: { type: "category" as const, data: sid, axisLabel: { fontSize: 9, rotate: 90 } },
      yAxis: { type: "category" as const, data: nid, inverse: true, axisLabel: { fontSize: 9 } },
      visualMap: { type: "piecewise" as const, dimension: 6, orient: "horizontal" as const, left: "center", bottom: 0,
        pieces: [{ value: 0, color: "#e03131", label: "< straight line (error)" }, { value: 1, color: "#b2f2bb", label: "1–1.5×" },
                 { value: 2, color: "#69db7c", label: "1.5–3×" }, { value: 3, color: "#f08c00", label: "> 3× (warning)" },
                 { value: 4, color: "#74c0fc", label: "with ship" }, { value: 5, color: "#ced4da", label: "no coordinates" }] },
      series: [{ type: "heatmap" as const, data: cells, progressive: 0 }],
    };
  }, [pairs, nodes, sites]);

  const onPick = useCallback((layer: Layer, index: number) =>
    setPicked((p) => (p && p.layer === layer && p.index === index ? null : { layer, index })), []);

  if (!data) return null;
  const tollYears = [...new Set(road.map((r) => r.price_year).filter((y) => y != null && y !== ""))];
  const ds = pairs.map((p) => p.d).filter(Number.isFinite);
  const pickedLabel = picked ? (picked.layer === "nodes" ? nodes[picked.index] : sites[picked.index]) : null;

  const uploadRoutes = async (file: File | null) => {
    if (!name) return;
    setRoutesMsg(null);
    try { const r = await api.putRoutes(name, file); await reload(); setRoutesMsg(r.routes ? `${r.routes.features} routes stored` : "routes removed"); }
    catch (e) { setRoutesMsg(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Stack>
      <Title order={3}>Road network</Title>
      <Text size="sm" c="dimmed">One row per allowed node–site pair: road distance one way (for pairs with a ship, the road parts only)
        and toll one way for the vehicle of the case. A pair that is not listed is not allowed. You are responsible for the values;
        the checks only report.</Text>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Group align="flex-end" mb="xs">
            <NumberInput size="xs" w={170} label="Price year of tolls" allowDecimal={false}
                         value={tollYears.length === 1 ? Number(tollYears[0]) : ""}
                         placeholder={tollYears.length > 1 ? "mixed" : "year"}
                         onChange={(v) => setTable("road", road.map((r) => ({ ...r, price_year: v === "" ? null : Number(v) })))} />
            <Text size="xs" c="dimmed">{road.length} pairs of {nodes.length * sites.length} · distance {fmt(Math.min(...ds), 1)}–{fmt(Math.max(...ds), 1)} km</Text>
          </Group>
          <DataTable table="road" height={470} columns={["node_id", "site_id", "distance_km", "toll_eur_oneway"]}
                     fill={{ price_year: tollYears.length === 1 ? tollYears[0] : null }}
                     columnLabels={{ distance_km: "distance (km)", toll_eur_oneway: "toll (one way)" }}
                     toolbar={<Button size="xs" variant="light" onClick={() => setMatrixOpen(true)}>Import matrices…</Button>} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <MapView nodes={nodes} sites={sites} lines={lines} onPick={onPick} picked={picked} height={470}
                   legend={<Text size="xs" mt={4} c="dimmed">
                     {pickedLabel ? `${pickedLabel.node_id ?? pickedLabel.site_id} ${pickedLabel.name ?? ""}: ${lines.features.length} pairs, green = short, red = long, dashed = with ship. ` : "Click a node or a site to show its pairs. "}
                     {routes ? "Lines follow routes.geojson where a route exists." : "Straight lines (no routes.geojson)."}
                   </Text>} />
          <Group align="flex-end" mt="xs">
            <FileInput size="xs" w={260} label="Route geometry (GeoJSON, map only)" accept=".geojson,.json" value={routesFile}
                       onChange={setRoutesFile} placeholder="LineStrings with node_id and site_id" clearable />
            <Button size="xs" disabled={!routesFile} onClick={() => uploadRoutes(routesFile)}>Upload</Button>
            {routes && <Button size="xs" variant="default" onClick={() => uploadRoutes(null)}>Remove</Button>}
            {routesMsg && <Text size="xs">{routesMsg}</Text>}
          </Group>
        </Grid.Col>
      </Grid>
      <Card withBorder padding="sm">
        <Text fw={500}>Road distance ÷ straight-line distance (nodes × sites)</Text>
        <Text size="xs" c="dimmed">Empty cell = pair not allowed. Below 1 is impossible by road; pairs with a ship are shown apart (road parts only);
          above 3 is suspicious. Shown for the values on screen.</Text>
        <Chart option={heat} height={Math.max(260, 14 * nodes.length + 110)} />
      </Card>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder padding="sm">
            <Stack gap="sm">
              <TableSensitivity label="all distances" params={["multiplier:road.distance_km"]} fileTable="road" />
              <TableSensitivity label="all tolls" params={["multiplier:road.toll_eur_oneway"]} fileTable="road" files={false} />
            </Stack>
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <ChecksBox prefixes={["schema.road", "empty.road", "road.", "prices."]} />
        </Grid.Col>
      </Grid>
      <MatrixImport opened={matrixOpen} onClose={() => setMatrixOpen(false)} />
    </Stack>
  );
}

