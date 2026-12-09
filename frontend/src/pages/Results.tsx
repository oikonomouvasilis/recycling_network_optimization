import { Alert, Anchor, Badge, Button, Card, Grid, Group, Menu, SegmentedControl, Select, Stack, Table, Tabs, Text,
         Title, Tooltip } from "@mantine/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Chart } from "../components/Chart";
import { MapView, num, valid } from "../components/MapView";
import type { CaseData, LineFeature, Lines, Row, RunMeta, Solution, SummaryRow } from "../types";

const fmt = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("en", { maximumFractionDigits: d });
const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
const SITE_COLORS = ["#1971c2", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5c940d", "#3b5bdb", "#a61e4d"];
const ok = (r: SummaryRow) => r.total_eur !== null && r.total_eur !== undefined && r.status !== "infeasible";

// ------------------------------------------------------------------------------------------- comparison
function Comparison({ runId, rows, currency }: { runId: string; rows: SummaryRow[]; currency: string }) {
  const base = useMemo(() => rows.filter((r) => r.scenario === "BASE").sort((a, b) => a.p - b.p), [rows]);
  const ps = useMemo(() => [...new Set(rows.map((r) => r.p))].sort((a, b) => a - b), [rows]);
  const scenarios = useMemo(() => [...new Set(rows.map((r) => r.scenario))].filter((s) => s !== "BASE"), [rows]);
  const at = useMemo(() => new Map(rows.map((r) => [`${r.scenario}\u0000${r.p}`, r])), [rows]);
  const feasibleBase = base.filter(ok);
  const best = feasibleBase.length ? feasibleBase.reduce((a, b) => (b.total_eur! < a.total_eur! ? b : a)) : null;
  const [tp, setTp] = useState<string>(String(best?.p ?? ps[0] ?? ""));

  const bars = useMemo(() => ({
    title: { text: `Total cost per year by p${best ? ` (minimum at p = ${best.p})` : ""}`, left: "center", textStyle: { fontSize: 13 } },
    grid: { left: 80, right: 20, top: 65, bottom: 55 },
    legend: { bottom: 0 },
    tooltip: { trigger: "axis" as const },
    xAxis: { type: "category" as const, data: base.map((r) => `p = ${r.p}`) },
    yAxis: { type: "value" as const, name: currency, axisLabel: { formatter: (v: number) => `${(v / 1e6).toFixed(1)} M` } },
    series: [
      { name: "fixed", key: "fixed_eur" }, { name: "tolls + fares", key: "tolls_fares_eur" }, { name: "fuel + CO₂", key: "fuel_co2_eur" },
    ].map((s, k) => ({
      name: s.name, type: "bar" as const, stack: "tc", data: base.map((r) => (ok(r) ? Math.round(Number(r[s.key as keyof SummaryRow])) : null)),
      ...(k === 2 ? { label: { show: true, position: "top" as const, formatter: (p: unknown) => {
        const r = base[(p as { dataIndex: number }).dataIndex];
        return ok(r) ? `${(r.total_eur! / 1e6).toFixed(2)} M${best && r.p === best.p ? " ◄ min" : ""}` : "infeasible";
      } } } : {}),
    })),
  }), [base, best, currency]);

  const tornado = useMemo(() => {
    const p = Number(tp);
    const b = at.get(`BASE\u0000${p}`);
    const items = scenarios.map((s) => {
      const r = at.get(`${s}\u0000${p}`);
      return { s, v: r && ok(r) && b && ok(b) ? (100 * (r.total_eur! - b.total_eur!)) / b.total_eur! : null, desc: r?.description ?? "" };
    }).filter((x) => x.v !== null).sort((a, b) => Math.abs(a.v!) - Math.abs(b.v!));
    return {
      title: { text: `Change of total cost from the base, p = ${p}`, left: "center", textStyle: { fontSize: 13 } },
      grid: { left: 90, right: 70, top: 40, bottom: 30, containLabel: true },
      tooltip: { formatter: (q: unknown) => { const i = items[(q as { dataIndex: number }).dataIndex]; return `${i.s}: ${pct(i.v!)}<br/>${i.desc}`; } },
      xAxis: { type: "value" as const, axisLabel: { formatter: (v: number) => `${v}%` } },
      yAxis: { type: "category" as const, data: items.map((i) => i.s) },
      series: [{ type: "bar" as const, data: items.map((i) => ({ value: +i.v!.toFixed(3), itemStyle: { color: i.v! >= 0 ? "#e03131" : "#2f9e44" },
                                                           label: { position: i.v! >= 0 ? ("right" as const) : ("left" as const) } })),
                 label: { show: true, formatter: (q: unknown) => pct(Number((q as { value: number }).value)) } }],
    };
  }, [tp, at, scenarios]);

  return (
    <Stack>
      <Group gap="xs">
        <Text size="sm" fw={500}>Summary of the run:</Text>
        <Anchor size="sm" href={api.summaryUrl(runId, "csv")}>CSV</Anchor>
        <Anchor size="sm" href={api.summaryUrl(runId, "xlsx")}>XLSX</Anchor>
      </Group>
      {base.length > 0 && (
        <Card withBorder padding="sm">
          <Text fw={500} mb="xs">Base case by p</Text>
          <Table fz="xs" striped>
            <Table.Thead><Table.Tr>
              <Table.Th>p</Table.Th><Table.Th>status</Table.Th><Table.Th ta="right">total / year</Table.Th><Table.Th ta="right">fixed</Table.Th>
              <Table.Th ta="right">tolls + fares</Table.Th><Table.Th ta="right">fuel + CO₂</Table.Th><Table.Th ta="right">investment</Table.Th>
              <Table.Th>open sites (size)</Table.Th><Table.Th ta="right">gap</Table.Th><Table.Th ta="right">s</Table.Th>
            </Table.Tr></Table.Thead>
            <Table.Tbody>
              {base.map((r) => (
                <Table.Tr key={r.p} fw={best && r.p === best.p ? 700 : undefined}>
                  <Table.Td>{r.p}</Table.Td>
                  <Table.Td>{ok(r) ? <Badge size="xs" color="green">{r.status}</Badge>
                    : <Tooltip label={r.cause} multiline w={360}><Badge size="xs" color="gray">{r.status}</Badge></Tooltip>}</Table.Td>
                  <Table.Td ta="right">{fmt(r.total_eur)}</Table.Td><Table.Td ta="right">{fmt(r.fixed_eur)}</Table.Td>
                  <Table.Td ta="right">{fmt(r.tolls_fares_eur)}</Table.Td><Table.Td ta="right">{fmt(r.fuel_co2_eur)}</Table.Td>
                  <Table.Td ta="right">{fmt(r.investment_eur)}{r.budget_eur != null && r.investment_eur != null ? ` (limit ${fmt(r.budget_eur)})` : ""}</Table.Td>
                  <Table.Td>{r.open_sites || r.cause}</Table.Td>
                  <Table.Td ta="right">{r.gap == null ? "—" : r.gap.toExponential(1)}</Table.Td><Table.Td ta="right">{fmt(r.seconds, 2)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Chart option={bars} height={300} name={`${runId}_total_cost_by_p`} />
        </Card>
      )}
      {scenarios.length > 0 && (
        <Card withBorder padding="sm">
          <Text fw={500}>Scenarios × p: total cost per year, change from the base, solution stability</Text>
          <Text size="xs" c="dimmed" mb="xs">Stability: “same” = same sites with the same sizes as the base; otherwise the share of base sites kept
            and the number of nodes served by another site.</Text>
          <Table.ScrollContainer minWidth={700}>
            <Table fz="xs" striped withColumnBorders>
              <Table.Thead><Table.Tr><Table.Th>scenario</Table.Th>{ps.map((p) => <Table.Th key={p} ta="right">p = {p}</Table.Th>)}</Table.Tr></Table.Thead>
              <Table.Tbody>
                {["BASE", ...scenarios].map((s) => (
                  <Table.Tr key={s}>
                    <Table.Td><Tooltip label={at.get(`${s}\u0000${ps[0]}`)?.description ?? ""} multiline w={320}><b>{s}</b></Tooltip></Table.Td>
                    {ps.map((p) => {
                      const r = at.get(`${s}\u0000${p}`);
                      const b = at.get(`BASE\u0000${p}`);
                      if (!r) return <Table.Td key={p} />;
                      if (!ok(r)) return <Table.Td key={p} ta="right"><Tooltip label={r.cause} multiline w={360}><Badge size="xs" color="gray">infeasible</Badge></Tooltip></Table.Td>;
                      const d = s !== "BASE" && b && ok(b) ? (100 * (r.total_eur! - b.total_eur!)) / b.total_eur! : null;
                      return (
                        <Table.Td key={p} ta="right">
                          <div>{fmt(r.total_eur)}{d !== null && <Text span size="xs" c={d >= 0 ? "red" : "green"}> {pct(d)}</Text>}</div>
                          {s !== "BASE" && (
                            <Text size="xs" c="dimmed">{r.same_layout ? "same" : r.stability != null ? `${Math.round(100 * r.stability)}% kept` : ""}
                              {r.changed_assignments != null && !r.same_layout ? ` · ${r.changed_assignments} moved` : r.changed_assignments ? ` · ${r.changed_assignments} moved` : ""}</Text>
                          )}
                        </Table.Td>
                      );
                    })}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {scenarios.length > 0 && (
        <Card withBorder padding="sm">
          <Group justify="space-between">
            <Text fw={500}>Tornado</Text>
            <SegmentedControl size="xs" value={tp} onChange={setTp} data={ps.map((p) => ({ label: `p = ${p}`, value: String(p) }))} />
          </Group>
          <Chart option={tornado} height={Math.max(260, 26 * scenarios.length + 80)} name={`${runId}_tornado_p${tp}`} />
        </Card>
      )}
    </Stack>
  );
}

// --------------------------------------------------------------------------------------------- solution
function SolutionView({ run, rows }: { run: RunMeta; rows: SummaryRow[] }) {
  const choices = rows.filter((r) => ok(r) && r.folder);
  const baseBest = choices.filter((r) => r.scenario === "BASE").sort((a, b) => a.total_eur! - b.total_eur!)[0] ?? choices[0];
  const [folder, setFolder] = useState<string | null>(baseBest?.folder ?? null);
  const [sol, setSol] = useState<Solution | null>(null);
  const [kase, setKase] = useState<CaseData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api.getCase(run.case).then(setKase).catch(() => setKase(null)); }, [run.case]);
  useEffect(() => {
    if (!folder) return;
    setError(null);
    api.solution(run.id, folder).then(setSol).catch((e) => { setSol(null); setError(String(e.message ?? e)); });
  }, [run.id, folder]);

  const nodes = useMemo(() => kase?.tables.nodes ?? [], [kase]);
  const sites = useMemo(() => kase?.tables.sites ?? [], [kase]);
  const cfg = kase?.config ?? {};
  const u = num(cfg.utilization) || 1;
  const Q = num(cfg.payload_t);
  const openList = sol?.open_sites ?? [];
  const colorOf = useMemo(() => new Map(openList.map((o, k) => [o.site_id, SITE_COLORS[k % SITE_COLORS.length]])), [openList]);
  const assignedTo = useMemo(() => new Map((sol?.assignment ?? []).map((a) => [a.node_id, a])), [sol]);
  const maxK = Math.max(1, ...openList.map((o) => o.capacity_t));

  const nodeStyle = useCallback((r: Row) => {
    const a = assignedTo.get(String(r.node_id));
    return { color: a ? colorOf.get(a.site_id) ?? "#868e96" : "#868e96",
             title: `${r.node_id} ${r.name ?? ""}\n${fmt(num(r.demand_t))} t/year${a ? `\n→ ${a.site_id}, ${fmt(a.d_km, 1)} km${a.sea ? ", with ship" : ""}` : ""}` };
  }, [assignedTo, colorOf]);
  const siteStyle = useCallback((r: Row) => {
    const o = openList.find((x) => x.site_id === String(r.site_id));
    if (!o) return { faded: true, size: 9, color: "#adb5bd" };
    return { size: 12 + 16 * Math.sqrt(o.capacity_t / maxK), color: colorOf.get(o.site_id), label: `${o.site_id} ${o.size_id}`,
             title: `${o.site_id} ${r.name ?? ""}\n${o.size_id}: ${fmt(o.inflow_t)} of ${fmt(o.capacity_t)} t (${(100 * o.fill / u).toFixed(1)}% of usable)` };
  }, [openList, colorOf, maxK, u]);

  const lines = useMemo<Lines>(() => {
    const routes = kase?.routes as Lines | null | undefined;
    const geo = new Map<string, LineFeature["geometry"]>();
    for (const f of routes?.features ?? []) if (f.geometry?.type === "LineString") geo.set(`${f.properties?.node_id}\u0000${f.properties?.site_id}`, f.geometry);
    const features: LineFeature[] = [];
    for (const a of sol?.assignment ?? []) {
      const n = nodes.find((r) => String(r.node_id) === a.node_id);
      const s = sites.find((r) => String(r.site_id) === a.site_id);
      if (!n || !s || !valid(n) || !valid(s)) continue;
      features.push({ type: "Feature", properties: { color: colorOf.get(a.site_id) ?? "#495057", dashed: Boolean(a.sea), width: 1.8 },
                      geometry: geo.get(`${a.node_id}\u0000${a.site_id}`) ?? { type: "LineString", coordinates: [[num(n.lon), num(n.lat)], [num(s.lon), num(s.lat)]] } });
    }
    return { type: "FeatureCollection", features };
  }, [sol, nodes, sites, colorOf, kase]);

  const fillChart = useMemo(() => ({
    title: { text: "Fill of open sites (inflow ÷ usable capacity u·K)", left: "center", textStyle: { fontSize: 13 } },
    grid: { left: 50, right: 20, top: 60, bottom: 30 },
    xAxis: { type: "category" as const, data: openList.map((o) => `${o.site_id} ${o.size_id}`) },
    yAxis: { type: "value" as const, max: 100, axisLabel: { formatter: "{value}%" } },
    series: [{ type: "bar" as const, data: openList.map((o) => ({ value: +(100 * o.fill / u).toFixed(1), itemStyle: { color: colorOf.get(o.site_id) } })),
               label: { show: true, position: "top" as const, formatter: "{c}%" } }],
  }), [openList, colorOf, u]);

  if (!choices.length) return <Text c="dimmed">No feasible solve in this run.</Text>;
  const recovery = num(cfg.recovery_rate);
  const totalW = (sol?.assignment ?? []).reduce((s, a) => s + a.W_t, 0);
  const files = ["solution.json", "open_sites.csv", "assignment.csv", "costs.csv", "solver.log", "run_meta.json"];

  return (
    <Stack>
      <Group align="flex-end">
        <Select label="Solve" w={360} searchable value={folder} onChange={setFolder}
                data={choices.map((r) => ({ value: r.folder, label: `${r.scenario} · p = ${r.p} · ${fmt(r.total_eur)}` }))} />
        {folder && (
          <Menu>
            <Menu.Target><Button variant="default" size="sm">Download</Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item component="a" href={api.workbookUrl(run.id, folder)}>All tables (XLSX)</Menu.Item>
              {files.map((f) => <Menu.Item key={f} component="a" href={api.runFileUrl(run.id, folder, f)}>{f}</Menu.Item>)}
            </Menu.Dropdown>
          </Menu>
        )}
      </Group>
      {error && <Alert color="red">{error}</Alert>}
      {!kase && <Alert color="yellow">The case “{run.case}” is not in the workspace any more: the map cannot be drawn.</Alert>}
      {sol && (
        <>
          <Grid>
            <Grid.Col span={{ base: 12, lg: 7 }}>
              <MapView nodes={nodes} sites={sites} lines={lines} nodeStyle={nodeStyle} siteStyle={siteStyle} height={520}
                       exportName={`${folder}_map`}
                       legend={<Text size="xs" c="dimmed" mt={4}>Open sites coloured, size of the square ~ capacity; nodes in the colour of their site;
                         dashed = with ship; closed candidates faded. Coordinates from the current case “{run.case}”.</Text>} />
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 5 }}>
              <Card withBorder padding="sm">
                <Text fw={500}>{sol.scenario} · p = {sol.p} · {sol.status}</Text>
                <Text size="xs" c="dimmed" mb="xs">{sol.description}</Text>
                <Table fz="xs">
                  <Table.Tbody>
                    <Table.Tr><Table.Td>fixed (investment annuity, operation, rent)</Table.Td><Table.Td ta="right">{fmt(sol.costs.fixed_eur)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>tolls + sea fares</Table.Td><Table.Td ta="right">{fmt(sol.costs.tolls_fares_eur)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>fuel + CO₂</Table.Td><Table.Td ta="right">{fmt(sol.costs.fuel_co2_eur)}</Table.Td></Table.Tr>
                    <Table.Tr fw={700}><Table.Td>total per year</Table.Td><Table.Td ta="right">{fmt(sol.costs.total_eur)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>investment of the solution</Table.Td><Table.Td ta="right">{fmt(sol.investment_eur)}{sol.budget_eur != null ? ` (limit ${fmt(sol.budget_eur)})` : ""}</Table.Td></Table.Tr>
                    {Number.isFinite(recovery) && <Table.Tr><Table.Td>recovered (η = {(100 * recovery).toFixed(1)}%)</Table.Td><Table.Td ta="right">{fmt(totalW * recovery)} t/year</Table.Td></Table.Tr>}
                    <Table.Tr><Table.Td>gap · time</Table.Td><Table.Td ta="right">{sol.gap == null ? "—" : sol.gap.toExponential(1)} · {fmt(sol.seconds, 2)} s</Table.Td></Table.Tr>
                  </Table.Tbody>
                </Table>
              </Card>
              <Card withBorder padding="sm" mt="sm"><Chart option={fillChart} height={220} name={`${folder}_fill`} /></Card>
            </Grid.Col>
          </Grid>
          <Card withBorder padding="sm">
            <Text fw={500} mb="xs">Open sites</Text>
            <Table fz="xs" striped>
              <Table.Thead><Table.Tr><Table.Th>site</Table.Th><Table.Th>size</Table.Th><Table.Th ta="right">capacity t</Table.Th>
                <Table.Th ta="right">inflow t</Table.Th><Table.Th ta="right">fill of u·K</Table.Th><Table.Th ta="right">fixed / year</Table.Th>
                <Table.Th ta="right">investment</Table.Th><Table.Th ta="right">nodes</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {openList.map((o) => (
                  <Table.Tr key={o.site_id}>
                    <Table.Td><span style={{ display: "inline-block", width: 10, height: 10, background: colorOf.get(o.site_id), marginRight: 6 }} />
                      {o.site_id} {String(sites.find((s) => String(s.site_id) === o.site_id)?.name ?? "")}</Table.Td>
                    <Table.Td>{o.size_id}</Table.Td><Table.Td ta="right">{fmt(o.capacity_t)}</Table.Td><Table.Td ta="right">{fmt(o.inflow_t)}</Table.Td>
                    <Table.Td ta="right">{(100 * o.fill / u).toFixed(1)}%</Table.Td><Table.Td ta="right">{fmt(o.fixed_eur)}</Table.Td>
                    <Table.Td ta="right">{fmt(o.investment_eur)}</Table.Td>
                    <Table.Td ta="right">{(sol.assignment ?? []).filter((a) => a.site_id === o.site_id).length}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
          <Card withBorder padding="sm">
            <Text fw={500} mb="xs">Assignment</Text>
            <Table.ScrollContainer minWidth={700} mah={420}>
              <Table fz="xs" striped stickyHeader>
                <Table.Thead><Table.Tr><Table.Th>node</Table.Th><Table.Th>site</Table.Th><Table.Th ta="right">demand t</Table.Th>
                  <Table.Th ta="right">distance km</Table.Th><Table.Th ta="right">trips</Table.Th><Table.Th>ship</Table.Th>
                  <Table.Th ta="right">tolls + fares</Table.Th><Table.Th ta="right">fuel + CO₂</Table.Th><Table.Th ta="right">C^A / year</Table.Th></Table.Tr></Table.Thead>
                <Table.Tbody>
                  {(sol.assignment ?? []).map((a) => (
                    <Table.Tr key={a.node_id}>
                      <Table.Td>{a.node_id} {String(nodes.find((n) => String(n.node_id) === a.node_id)?.name ?? "")}</Table.Td>
                      <Table.Td>{a.site_id}</Table.Td><Table.Td ta="right">{fmt(a.W_t, 1)}</Table.Td><Table.Td ta="right">{fmt(a.d_km, 1)}</Table.Td>
                      <Table.Td ta="right">{Number.isFinite(Q) && Q > 0 ? Math.ceil(a.W_t / Q - 1e-9) : "—"}</Table.Td><Table.Td>{a.sea ? "yes" : ""}</Table.Td>
                      <Table.Td ta="right">{fmt(a.tolls_fares_eur)}</Table.Td><Table.Td ta="right">{fmt(a.fuel_co2_eur)}</Table.Td>
                      <Table.Td ta="right">{fmt(a.CA_eur)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        </>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------------------- previous runs
function PreviousRuns({ current, open }: { current: string | null; open: (id: string) => void }) {
  const [list, setList] = useState<RunMeta[] | null>(null);
  useEffect(() => { api.runs().then(setList).catch(() => setList([])); }, []);
  if (!list) return null;
  if (!list.length) return <Text c="dimmed">No runs in this workspace yet.</Text>;
  return (
    <Table fz="xs" striped highlightOnHover>
      <Table.Thead><Table.Tr><Table.Th>created</Table.Th><Table.Th>case</Table.Th><Table.Th>scenarios</Table.Th><Table.Th>p</Table.Th>
        <Table.Th>status</Table.Th><Table.Th ta="right">solves</Table.Th><Table.Th>version</Table.Th><Table.Th /></Table.Tr></Table.Thead>
      <Table.Tbody>
        {list.map((r) => (
          <Table.Tr key={r.id} fw={r.id === current ? 700 : undefined}>
            <Table.Td>{r.created?.replace("T", " ") ?? r.id}</Table.Td><Table.Td>{r.case}</Table.Td>
            <Table.Td>{Array.isArray(r.params.scenarios) ? r.params.scenarios.join(", ") : r.params.scenarios}</Table.Td>
            <Table.Td>{r.params.p ? r.params.p.join(", ") : "from case"}</Table.Td>
            <Table.Td><Badge size="xs" color={r.status === "done" ? "green" : r.status === "error" ? "red" : "gray"}>{r.status}</Badge></Table.Td>
            <Table.Td ta="right">{r.solved}</Table.Td><Table.Td>{r.version ?? "—"}</Table.Td>
            <Table.Td>{r.summary ? <Button size="compact-xs" variant="light" onClick={() => open(r.id)}>Open</Button> : null}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** Results (UI-F9): comparison of a run, one solution, previous runs. */
export function ResultsPage({ runId, setRunId }: { runId: string | null; setRunId: (id: string) => void }) {
  const [tab, setTab] = useState<string | null>(runId ? "comparison" : "runs");
  const [run, setRun] = useState<(RunMeta & { rows: SummaryRow[] | null }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!runId) return;
    setError(null);
    api.run(runId).then(setRun).catch((e) => { setRun(null); setError(String(e.message ?? e)); });
  }, [runId]);
  const [currency, setCurrency] = useState("");
  useEffect(() => { if (run) api.getCase(run.case).then((c) => setCurrency(String(c.config.currency ?? ""))).catch(() => undefined); }, [run]);

  return (
    <Stack>
      <Title order={3}>Results</Title>
      {run && <Text size="sm" c="dimmed">Run {run.id} · case {run.case} · {run.status} · {run.rows?.length ?? 0} solves</Text>}
      {error && <Alert color="red">{error}</Alert>}
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="comparison" disabled={!run?.rows}>Comparison</Tabs.Tab>
          <Tabs.Tab value="solution" disabled={!run?.rows}>Solution</Tabs.Tab>
          <Tabs.Tab value="runs">Previous runs</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="comparison" pt="md">{run?.rows && <Comparison runId={run.id} rows={run.rows} currency={currency} />}</Tabs.Panel>
        <Tabs.Panel value="solution" pt="md">{run?.rows && tab === "solution" && <SolutionView key={run.id} run={run} rows={run.rows} />}</Tabs.Panel>
        <Tabs.Panel value="runs" pt="md">
          {tab === "runs" && <PreviousRuns current={runId} open={(id) => { setRunId(id); setTab("comparison"); }} />}
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
