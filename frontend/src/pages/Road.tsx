// Step 5 of 9: Road network (road.csv): one row per allowed node-site pair.
// - distance d_ij (km) -> litres (P3); one-way toll tau_ij and its price year -> assignment cost (P4)
// - a pair that is not in the table cannot be assigned: this is how the allowed pairs are defined
// Pairs can be imported as two node x site matrices (distance, toll). Road geometry (routes.geojson, from OSRM)
// only draws the maps and is never used by the model.
import { Alert, Button, Card, FileInput, Grid, Group, Modal, NumberInput, Progress, Stack, Text, TextInput, Title } from "@mantine/core";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Chart } from "../components/Chart";
import { ChecksBox } from "../components/Checks";
import { DataTable } from "../components/DataTable";
import { haversineKm, MapView, num, valid } from "../components/MapView";
import { TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import { HelpTitle } from "../components/Help";
import { RouteChooser, useRouteLines } from "../components/Routes";
import type { OsrmJob } from "../types";

const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en", { maximumFractionDigits: d }) : "—");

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

/** Ports of the sea legs (id, name, coordinates): edited here or on Sea transport; used to draw the port stops. */
function PortsDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { data, setTable } = useCase();
  const present = data?.tables.ports != null;
  return (
    <Modal opened={opened} onClose={onClose} title="Ports" size="lg">
      <Stack>
        <Text size="sm">One row per port: the id used in the sea legs (port_a, port_b), a name and its coordinates. Add a row,
          paste from a spreadsheet or import a file. Ports are used only for the map: a route with a ship stops at its ports.</Text>
        {present ? <DataTable table="ports" height={300} />
          : <Button size="xs" variant="light" onClick={() => setTable("ports", [])}>Add a ports table to this case</Button>}
        <Group justify="flex-end"><Button variant="default" onClick={onClose}>Close</Button></Group>
      </Stack>
    </Modal>
  );
}

/** Road geometry of all pairs from an OSRM server, stored as routes.geojson of the case (map only). */
function OsrmDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { name, reload } = useCase();
  const [server, setServer] = useState("");
  const [job, setJob] = useState<OsrmJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = job?.state === "running";

  useEffect(() => {                      // follow a running download, also after the dialog was closed and opened again
    if (!opened || !name) return;
    let stop = false;
    const tick = async () => {
      try {
        const j = await api.osrmStatus(name);
        if (stop) return;
        setJob(j);
        if (j.state === "running") setTimeout(tick, 1000);
        else if (j.state === "done") await reload();
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    };
    tick();
    return () => { stop = true; };
  }, [opened, name, reload, job?.state === "running"]);   // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    if (!name) return;
    setError(null);
    try { setJob(await api.osrmStart(name, server.trim() || null, server.trim() ? 0 : 1)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const pct = job?.total ? Math.round((100 * (job.done ?? 0)) / job.total) : 0;
  return (
    <Modal opened={opened} onClose={onClose} title="Get road routes from OSRM" size="lg">
      <Stack>
        <Text size="sm">Draws every pair on the maps along the road instead of a straight line. For a pair with a ship the road
          parts go to and from its ports (ports need coordinates). The routes are only for the maps: costs always use the
          distances of the table.</Text>
        <Alert color="yellow" title="Before you start">
          The coordinates of the nodes, sites and ports are sent to the OSRM server. The public server answers about one route
          per second, so a large case takes long (e.g. 900 routes ≈ 15–45 min); you can close this window and come back.
          Route data © OpenStreetMap contributors (ODbL).
        </Alert>
        <TextInput label="OSRM server (empty = public demo server)" placeholder="https://router.project-osrm.org"
                   value={server} onChange={(e) => setServer(e.currentTarget.value)} disabled={running} />
        {job && job.state !== "idle" && (
          <Stack gap={4}>
            <Progress value={pct} animated={running} />
            <Text size="sm">
              {running ? `Downloading: ${job.done ?? 0} of ${job.total || "…"} routes`
                : job.state === "done" ? `Done: ${job.lines} lines stored for the maps.`
                : job.state === "cancelled" ? "Cancelled: nothing was stored; a new start continues from the routes already downloaded."
                : `Error: ${job.error}`}
              {job.failed ? ` · ${job.failed} failed (start again to retry them)` : ""}
            </Text>
          </Stack>
        )}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          {running
            ? <Button color="red" variant="light" onClick={async () => name && setJob(await api.osrmCancel(name))}>Cancel download</Button>
            : <Button onClick={start}>{job?.state === "done" ? "Download again" : "Start"}</Button>}
          <Button variant="default" onClick={onClose}>Close</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Road network (UI-F5): table of pairs, matrix import, map of the pairs of one node or site, quality heatmap. */
export function RoadPage() {
  const { name, data, setTable, reload } = useCase();
  const [matrixOpen, setMatrixOpen] = useState(false);
  const [portsOpen, setPortsOpen] = useState(false);
  const [osrmOpen, setOsrmOpen] = useState(false);
  // routes are shown for the chosen nodes × chosen sites (lists, not map clicks)
  const [selNodes, setSelNodes] = useState<string[]>([]);
  const [selSites, setSelSites] = useState<string[]>([]);
  const [routesFile, setRoutesFile] = useState<File | null>(null);
  const [routesMsg, setRoutesMsg] = useState<string | null>(null);
  const nodes = useMemo(() => data?.tables.nodes ?? [], [data]);
  const sites = useMemo(() => data?.tables.sites ?? [], [data]);
  const road = useMemo(() => data?.tables.road ?? [], [data]);
  const sea = useMemo(() => new Set((data?.tables.sea_paths ?? []).map((r) => `${r.node_id}\u0000${r.site_id}`)), [data]);

  const nodeAt = useMemo(() => new Map(nodes.map((r) => [String(r.node_id), r])), [nodes]);
  const siteAt = useMemo(() => new Map(sites.map((r) => [String(r.site_id), r])), [sites]);
  const pairs = useMemo(() => road.map((r) => {
    const n = nodeAt.get(String(r.node_id));
    const s = siteAt.get(String(r.site_id));
    const straight = n && s && valid(n) && valid(s) ? haversineKm(num(n.lat), num(n.lon), num(s.lat), num(s.lon)) : NaN;
    return { r, n, s, d: num(r.distance_km), straight, ship: sea.has(`${r.node_id}\u0000${r.site_id}`) };
  }), [road, nodeAt, siteAt, sea]);

  const { lines, usedPorts } = useRouteLines(selNodes, selSites);
  const routes = data?.routes != null;

  const regions = useMemo(() => [...new Set(nodes.map((r) => String(r.region ?? "")))].sort(), [nodes]);
  const heat = useMemo(() => {
    const nid = nodes.map((r) => String(r.node_id));
    const sid = sites.map((r) => String(r.site_id));
    const nname = nodes.map((r) => String(r.name ?? r.node_id)), sname = sites.map((r) => String(r.name ?? r.site_id));
    const cls = (q: number | null, ship: boolean) => (ship ? 4 : q === null ? 5 : q < 1 ? 0 : q < 1.5 ? 1 : q <= 3 ? 2 : 3);
    const cells = pairs.filter((p) => p.n && p.s).map((p) => {
      const q = Number.isFinite(p.straight) && p.straight > 0 ? +(p.d / p.straight).toFixed(3) : null;
      return [sid.indexOf(String(p.r.site_id)), nid.indexOf(String(p.r.node_id)), q, p.d, p.straight, p.ship ? 1 : 0, cls(q, p.ship)];
    });
    return {
      grid: { left: 130, right: 20, top: 10, bottom: 150 },
      tooltip: { formatter: (p: unknown) => {
        const [x, y, q, d, st, ship] = (p as { value: (number | null)[] }).value;
        return `${nname[y!]} (${nid[y!]}) → ${sname[x!]} (${sid[x!]})<br/>road ${fmt(d!, 1)} km · straight ${fmt(st!, 1)} km<br/>ratio ${q ?? "—"}${ship ? " · ship" : ""}`;
      } },
      xAxis: { type: "category" as const, data: sname, axisLabel: { fontSize: 9, rotate: 90, interval: 0 } },
      yAxis: { type: "category" as const, data: nname, inverse: true, axisLabel: { fontSize: 9, interval: 0 } },
      visualMap: { type: "piecewise" as const, dimension: 6, orient: "horizontal" as const, left: "center", bottom: 0,
        pieces: [{ value: 0, color: "#e03131", label: "< straight line (error)" }, { value: 1, color: "#b2f2bb", label: "1–1.5×" },
                 { value: 2, color: "#69db7c", label: "1.5–3×" }, { value: 3, color: "#f08c00", label: "> 3× (warning)" },
                 { value: 4, color: "#74c0fc", label: "with ship" }, { value: 5, color: "#ced4da", label: "no coordinates" }] },
      series: [{ type: "heatmap" as const, data: cells, progressive: 0 }],
    };
  }, [pairs, nodes, sites]);


  if (!data) return null;
  const tollYears = [...new Set(road.map((r) => r.price_year).filter((y) => y != null && y !== ""))];
  const ds = pairs.map((p) => p.d).filter(Number.isFinite);
  const cur = String(data.config.currency ?? "");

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
          <HelpTitle title="Table of node–site pairs" help={{
            what: "One row per allowed pair: road distance and toll, both one way. For a pair with a ship only the road parts are given; the ship fare is on Sea transport. A pair that is not listed is not allowed.",
            used: "Saved as road.csv. Import matrices… reads a nodes × sites table of distances and one of tolls. The year above is the price year of the tolls." }} />
          <DataTable table="road" height={470} columns={["node_id", "site_id", "distance_km", "toll_eur_oneway"]}
                     fill={{ price_year: tollYears.length === 1 ? tollYears[0] : null }}
                     columnLabels={{ distance_km: "distance (km)", toll_eur_oneway: `toll (${cur}, one way)` }}
                     toolbar={<Button size="xs" variant="light" onClick={() => setMatrixOpen(true)}>Import matrices…</Button>} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <HelpTitle title="Routes on the map" help={{
            what: "Choose routes (button above the map): tick demand nodes and sites; the map draws the allowed pairs between them (only nodes ticked = to all sites, only sites ticked = from all nodes), green = short, red = long (road distance of the table). A pair with a ship goes by road to its port, by ship (blue, dashed) to the other port and by road to the site; ports need coordinates (Sea transport).",
            used: "Display only. Lines follow the road geometry of routes.geojson where it exists, otherwise they are straight. Costs always use the distances of the table." }} />
          <MapView nodes={nodes} sites={sites} ports={usedPorts} lines={lines} height={470}
                   tools={<><Button size="compact-xs" variant="light" onClick={() => setPortsOpen(true)}>Ports…</Button><RouteChooser nodes={nodes} sites={sites} regions={regions} selNodes={selNodes} selSites={selSites}
                                        setSelNodes={setSelNodes} setSelSites={setSelSites} /></>}
                   legend={<Text size="xs" mt={4} c="dimmed">
                     {lines.features.length ? `${lines.features.length} lines · green = short, red = long, blue dashed = ship. ` : "Choose routes: tick nodes and/or sites. "}
                     {routes ? "Lines follow routes.geojson where a route exists." : "Straight lines (no routes.geojson)."}
                   </Text>} />
          <Group align="flex-end" mt="xs">
            <HelpTitle size="xs" title="Route geometry" help={{
              what: "Road lines of the pairs for the maps: either Get road routes (OSRM)… downloads them for this case, or you upload your own GeoJSON (one LineString per pair with properties node_id and site_id; for a pair with a ship, part = node, via1, via2… or site for its road parts). Without it the maps draw straight lines.",
              used: "Only for drawing the routes on the map; costs use the distances of the table. Command line: rno routes --case <folder>." }} />
            <FileInput size="xs" w={260} label="Route geometry (GeoJSON, map only)" accept=".geojson,.json" value={routesFile}
                       onChange={setRoutesFile} placeholder="LineStrings with node_id and site_id" clearable />
            <Button size="xs" disabled={!routesFile} onClick={() => uploadRoutes(routesFile)}>Upload</Button>
            <Button size="xs" variant="light" onClick={() => setOsrmOpen(true)}>Get road routes (OSRM)…</Button>
            {routes && <Button size="xs" variant="default" onClick={() => uploadRoutes(null)}>Remove</Button>}
            {routesMsg && <Text size="xs">{routesMsg}</Text>}
          </Group>
        </Grid.Col>
      </Grid>
      <Card withBorder padding="sm">
        <HelpTitle title="Road distance ÷ straight-line distance (nodes × sites)" help={{
          what: "For every pair, the road distance of the table divided by the straight-line distance between the coordinates. Hover a cell for both distances.",
          used: "A check of the input only: below 1 is impossible by road, above 3 is suspicious. It does not change any cost." }} />
        <Text size="xs" c="dimmed">Empty cell = pair not allowed. Below 1 is impossible by road; pairs with a ship are shown apart (road parts only);
          above 3 is suspicious. Shown for the values on screen.</Text>
        <Chart option={heat} height={Math.max(260, 14 * nodes.length + 110)} />
      </Card>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder padding="sm">
            <Stack gap="sm">
              <HelpTitle title="Sensitivity" help={{
                what: "A factor on all road distances or on all tolls, or an alternative road file.",
                used: "Each change you switch on becomes a scenario of the run (screen 8); the base case is not changed." }} />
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
      <PortsDialog opened={portsOpen} onClose={() => setPortsOpen(false)} />
      <OsrmDialog opened={osrmOpen} onClose={() => setOsrmOpen(false)} />
    </Stack>
  );
}

