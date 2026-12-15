// Step 9 of 9: Results of a run (read only).
// - summary: cost per p of the base case and the minimum, then scenarios x p with the change from the base and the
//   stability of the solution (sites kept, same layout)
// - one solution: open sites with fill, assignment of every node, cost terms, independent check, LP bound,
//   second-best layout, map
// - downloads: summary (CSV/XLSX) and the tables of each solve
import { Alert, Anchor, Badge, Button, Card, Grid, Group, Menu, SegmentedControl, Select, Stack, Table, Tabs, Text,
         Title, Tooltip } from "@mantine/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Chart } from "../components/Chart";
import { HelpButton, HelpTitle, type HelpText } from "../components/Help";
import { MapView, nodeLabel, num, siteLabel } from "../components/MapView";
import { pairLines } from "../components/Routes";
import { scenarioText } from "../scenarioText";
import type { CaseData, Row, RunMeta, Solution, SummaryRow } from "../types";

const fmt = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("en", { maximumFractionDigits: d });
const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
const SITE_COLORS = ["#1971c2", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5c940d", "#3b5bdb", "#a61e4d"];
const COST_PARTS = [{ name: "fixed", key: "fixed_eur", color: "#4c6ef5" }, { name: "tolls + fares", key: "tolls_fares_eur", color: "#a9e34b" },
                    { name: "fuel + CO₂", key: "fuel_co2_eur", color: "#495057" }] as const;
/** Small column heading with an explanation. */
const Th = ({ label, help, right }: { label: string; help: HelpText; right?: boolean }) => (
  <Table.Th ta={right ? "right" : undefined}><Group gap={4} wrap="nowrap" justify={right ? "flex-end" : undefined}>{label}<HelpButton title={label} help={help} /></Group></Table.Th>
);
const ok = (r: SummaryRow) => r.total_eur !== null && r.total_eur !== undefined && r.status !== "infeasible";

// ------------------------------------------------------------------------------------------- comparison
function Comparison({ runId, rows, currency, label, layout }: { runId: string; rows: SummaryRow[]; currency: string; label: (s: string) => string;
                                                                  layout: (s: string | null | undefined) => string }) {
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
    series: COST_PARTS.map((s, k) => ({
      name: s.name, type: "bar" as const, stack: "tc", itemStyle: { color: s.color }, data: base.map((r) => (ok(r) ? Math.round(Number(r[s.key as keyof SummaryRow])) : null)),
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
      return { s: label(s), v: r && ok(r) && b && ok(b) ? (100 * (r.total_eur! - b.total_eur!)) / b.total_eur! : null };
    }).filter((x) => x.v !== null).sort((a, b) => Math.abs(a.v!) - Math.abs(b.v!));
    return {
      title: { text: `Change of total cost from the base, p = ${p}`, left: "center", textStyle: { fontSize: 13 } },
      grid: { left: 20, right: 70, top: 40, bottom: 30, containLabel: true },
      tooltip: { formatter: (q: unknown) => { const i = items[(q as { dataIndex: number }).dataIndex]; return `${i.s}: ${pct(i.v!)}`; } },
      xAxis: { type: "value" as const, axisLabel: { formatter: (v: number) => `${v}%` } },
      yAxis: { type: "category" as const, data: items.map((i) => i.s), axisLabel: { fontSize: 11, width: 330, overflow: "break" as const } },
      series: [{ type: "bar" as const, data: items.map((i) => ({ value: +i.v!.toFixed(3), itemStyle: { color: i.v! >= 0 ? "#e03131" : "#2f9e44" },
                                                           label: { position: i.v! >= 0 ? ("right" as const) : ("left" as const) } })),
                 label: { show: true, formatter: (q: unknown) => pct(Number((q as { value: number }).value)) } }],
    };
  }, [tp, at, scenarios, label]);

  // all scenarios of one p, sorted by total cost, with their cost parts and the change from the base
  const ranked = useMemo(() => {
    const p = Number(tp);
    const b = at.get(`BASE\u0000${p}`);
    const items = ["BASE", ...scenarios].map((s) => ({ s, r: at.get(`${s}\u0000${p}`) }))
      .filter((x): x is { s: string; r: SummaryRow } => Boolean(x.r && ok(x.r)))
      .sort((x, y) => y.r.total_eur! - x.r.total_eur!);
    const infeasible = ["BASE", ...scenarios].filter((s) => { const r = at.get(`${s}\u0000${p}`); return r && !ok(r); });
    const change = (r: SummaryRow) => (b && ok(b) ? (100 * (r.total_eur! - b.total_eur!)) / b.total_eur! : null);
    return {
      infeasible,
      height: Math.max(280, 30 * items.length + 110),
      option: {
        title: { text: `Total cost per year by scenario, p = ${p} (highest at the top)`, left: "center", textStyle: { fontSize: 13 } },
        grid: { left: 20, right: 150, top: 40, bottom: 40, containLabel: true },
        legend: { bottom: 0 },
        tooltip: { trigger: "axis" as const, axisPointer: { type: "shadow" as const }, formatter: (qs: unknown) => {
          const q = qs as { dataIndex: number; seriesName: string; value: number }[];
          const it = items[q[0].dataIndex];
          const d = change(it.r);
          return `<b>${label(it.s)}</b><br/>${q.map((x) => `${x.seriesName}: ${fmt(x.value)}`).join("<br/>")}`
            + `<br/><b>total: ${fmt(it.r.total_eur)}</b>${it.s !== "BASE" && d !== null ? ` (${pct(d)} from the base)` : ""}<br/>open sites: ${layout(it.r.open_sites)}`;
        } },
        xAxis: { type: "value" as const, name: currency, axisLabel: { formatter: (v: number) => `${(v / 1e6).toFixed(1)} M` } },
        yAxis: { type: "category" as const, inverse: true, data: items.map((x) => label(x.s)),
                 axisLabel: { fontSize: 11, width: 330, overflow: "break" as const, formatter: (v: string) => (v === "Base case" ? `{b|${v}}` : v), rich: { b: { fontWeight: "bold" as const } } } },
        series: COST_PARTS.map((c, k) => ({
          name: c.name, type: "bar" as const, stack: "tc", itemStyle: { color: c.color },
          data: items.map((x) => ({ value: Math.round(Number(x.r[c.key as keyof SummaryRow])),
                                    itemStyle: x.s === "BASE" ? { color: c.color, borderColor: "#e03131", borderWidth: 2 } : undefined })),
          ...(k === COST_PARTS.length - 1 ? { label: { show: true, position: "right" as const, formatter: (q: unknown) => {
            const it = items[(q as { dataIndex: number }).dataIndex];
            const d = change(it.r);
            return `${(it.r.total_eur! / 1e6).toFixed(2)} M${it.s === "BASE" ? " (base)" : d !== null ? `  ${pct(d)}` : ""}`;
          } } } : {}),
        })),
      },
    };
  }, [tp, at, scenarios, label, currency, layout]);

  return (
    <Stack>
      <Group gap="xs">
        <Text size="sm" fw={500}>Summary of the run:</Text>
        <HelpButton title="Summary of the run" help={{ what: "One row per solve (scenario × p) with status, costs, investment, open sites and stability.", used: "Download for tables and charts outside the application." }} />
        <Anchor size="sm" href={api.summaryUrl(runId, "csv")}>CSV</Anchor>
        <Anchor size="sm" href={api.summaryUrl(runId, "xlsx")}>XLSX</Anchor>
      </Group>
      {base.length > 0 && (
        <Card withBorder padding="sm">
          <HelpTitle title="Base case by p" help={{
            what: "The optimal solution of the base case for each number of facilities p; the row in bold has the lowest total cost.",
            used: "Total cost per year = fixed cost of the open facilities + assignment cost of all nodes (objective 1)." }} />
          <Table.ScrollContainer minWidth={1400} maxHeight={360} mt="xs">
          <Table fz="xs" striped stickyHeader>
            <Table.Thead><Table.Tr>
              <Th label="p" help={{ what: "Number of facilities opened (exactly p).", used: "Each p is solved separately." }} />
              <Th label="status" help={{ what: "optimal = proven best solution; time limit = best found, with a gap; infeasible = no solution (hover for the cause).", used: "Only solved rows enter the charts." }} />
              <Th right label="total / year" help={{ what: "Total cost per year of the solution, in the base price year.", used: "Objective (1): fixed + tolls and fares + fuel and CO₂.", formula: "TC = Σ C^f_is x_is + Σ C^A_ij y_ij" }} />
              <Th right label="fixed" help={{ what: "Fixed cost per year of the open facilities: investment annuity, operation and rent.", used: "P1.", formula: "C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i" }} />
              <Th right label="tolls + fares" help={{ what: "Tolls and sea fares of all trips per year, both ways.", used: "Part of the assignment cost P4.", formula: "2 T_j (τ_ij + f_ij)" }} />
              <Th right label="fuel + CO₂" help={{ what: "Diesel and CO₂ cost of all trips per year.", used: "Part of the assignment cost P4.", formula: "L_ij (C^D + e^D c_CO2 ÷ 1000)" }} />
              <Th right label="investment" help={{ what: "Total investment of the open facilities (not annualised).", used: "Compared with the investment limit, if one is set (constraint 9)." }} />
              <Th label="open sites (size)" help={{ what: "Open sites and the size opened at each (site:size).", used: "The layout of the solution." }} />
              <Th right label="gap" help={{ what: "Relative gap between the solution and the best bound of the solver; 0 = proven optimal.", used: "Quality of the solution." }} />
              <Th right label="s" help={{ what: "Solve time in seconds.", used: "Information only." }} />
              <Th label="checked" help={{ what: "✓ = the solution was checked again without the solver: binary values, every constraint (2)–(9) and the objective against the sum of the cost terms.", used: "Proof that the reported solution is valid. Hover for the checks." }} />
              <Th right label="LP bound" help={{ what: "Optimum of the LP relaxation (x and y allowed between 0 and 1) and how far it is below the integer optimum.", used: "A lower bound on the total cost; a small distance means a tight formulation (constraints 6 and 7).", formula: "(TC − LP) ÷ TC" }} />
              <Th label="second-best layout" help={{ what: "Best layout other than the optimal one (open sites with their sizes) and how much more it costs per year. Only if the run was made with “Also find the second-best layout”.", used: "Robustness of the choice of sites." }} />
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
                  <Table.Td>{r.open_sites ? layout(r.open_sites) : r.cause}</Table.Td>
                  <Table.Td ta="right">{r.gap == null ? "—" : r.gap.toExponential(1)}</Table.Td><Table.Td ta="right">{fmt(r.seconds, 2)}</Table.Td>
                  <Table.Td>{r.verified == null ? "—" : r.verified ? <Text span c="green" size="xs">✓</Text> : <Text span c="red" size="xs" fw={700}>failed</Text>}</Table.Td>
                  <Table.Td ta="right">{r.lp_bound_eur == null ? "—" : `${fmt(r.lp_bound_eur)} (−${(100 * (r.lp_gap ?? 0)).toFixed(2)}%)`}</Table.Td>
                  <Table.Td>{r.second_total_eur == null ? "—" : `${layout(r.second_open_sites)}: +${fmt(r.second_total_eur - (r.total_eur ?? 0))} (+${(r.second_diff_pct ?? 0).toFixed(2)}%)`}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          </Table.ScrollContainer>
          <Chart option={bars} height={300} name={`${runId}_total_cost_by_p`} />
        </Card>
      )}
      {scenarios.length > 0 && (
        <Card withBorder padding="sm">
          <HelpTitle title="Scenarios × p: total cost per year, change from the base, solution stability" help={{
            what: "For every scenario and p: the total cost per year, its change in % from the base case with the same p, and how much the layout changes.",
            used: "Shows which assumptions move the cost most and whether the chosen sites stay the same. Hover an infeasible mark for its cause." }} />
          <Text size="xs" c="dimmed" mb="xs">Stability: “same” = same sites with the same sizes as the base; otherwise the share of base sites kept
            and the number of nodes served by another site.</Text>
          <Table.ScrollContainer minWidth={900} maxHeight={520}>
            <Table fz="xs" striped withColumnBorders stickyHeader>
              <Table.Thead><Table.Tr><Table.Th>scenario</Table.Th>{ps.map((p) => <Table.Th key={p} ta="right">p = {p}</Table.Th>)}</Table.Tr></Table.Thead>
              <Table.Tbody>
                {["BASE", ...scenarios].map((s) => (
                  <Table.Tr key={s}>
                    <Table.Td>{s === "BASE" ? <b>{label(s)}</b> : label(s)}</Table.Td>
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
                              {r.changed_assignments ? `, ${r.changed_assignments} nodes moved` : ""}</Text>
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
            <HelpTitle title="All costs by scenario" help={{
              what: "Every scenario and the base case for one p, sorted by total cost per year (highest at the top), with the three cost parts stacked and the change from the base at the end of each bar. The base case has a red border.",
              used: "Shows at a glance which scenarios raise or lower the cost and which cost part changes. Hover a bar for the amounts and the open sites." }} />
            <SegmentedControl size="xs" value={tp} onChange={setTp} data={ps.map((p) => ({ label: `p = ${p}`, value: String(p) }))} />
          </Group>
          <Chart option={ranked.option} height={ranked.height} name={`${runId}_costs_by_scenario_p${tp}`} />
          {ranked.infeasible.length > 0 && <Text size="xs" c="dimmed">Infeasible with p = {tp} (not shown): {ranked.infeasible.map(label).join("; ")}.</Text>}
        </Card>
      )}
      {scenarios.length > 0 && (
        <Card withBorder padding="sm">
          <Group justify="space-between">
            <HelpTitle title="Tornado" help={{
              what: "Change of the total cost from the base case for each scenario, for one p, sorted by size (largest at the top); red = more expensive, green = cheaper.",
              used: "Sensitivity of the result to each assumption." }} />
            <SegmentedControl size="xs" value={tp} onChange={setTp} data={ps.map((p) => ({ label: `p = ${p}`, value: String(p) }))} />
          </Group>
          <Chart option={tornado} height={Math.max(260, 26 * scenarios.length + 80)} name={`${runId}_tornado_p${tp}`} />
        </Card>
      )}
    </Stack>
  );
}

// --------------------------------------------------------------------------------------------- solution
function SolutionView({ run, rows, label }: { run: RunMeta; rows: SummaryRow[]; label: (s: string) => string }) {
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

  const nameOf = useMemo(() => new Map([...nodes.map((r) => [String(r.node_id), String(r.name ?? r.node_id)] as const),
                                          ...sites.map((r) => [String(r.site_id), String(r.name ?? r.site_id)] as const)]), [nodes, sites]);
  const nm = (id: string) => nameOf.get(id) ?? id;
  const nodeStyle = useCallback((r: Row) => {
    const a = assignedTo.get(String(r.node_id));
    return { color: a ? colorOf.get(a.site_id) ?? "#868e96" : "#868e96",
             title: `${nodeLabel(r)}${a ? `\n→ ${nameOf.get(a.site_id) ?? a.site_id}, ${fmt(a.d_km, 1)} km${a.sea ? ", with ship" : ""}` : ""}` };
  }, [assignedTo, colorOf, nameOf]);
  const siteStyle = useCallback((r: Row) => {
    const o = openList.find((x) => x.site_id === String(r.site_id));
    if (!o) return { faded: true, size: 13, color: "#adb5bd" };
    return { size: 16 + 18 * Math.sqrt(o.capacity_t / maxK), color: colorOf.get(o.site_id), label: `${String(r.name ?? o.site_id)} ${o.size_id}`,
             title: `${siteLabel(r)}\n${o.size_id}: ${fmt(o.inflow_t)} of ${fmt(o.capacity_t)} t (${(100 * o.fill / u).toFixed(1)}% of usable)` };
  }, [openList, colorOf, maxK, u]);

  // assignments along the real roads and ports of the case (routes.geojson), in the colour of their site
  const route = useMemo(() => pairLines(kase, (sol?.assignment ?? []).map((a) => ({
    node_id: a.node_id, site_id: a.site_id, color: colorOf.get(a.site_id) ?? "#495057", width: 2,
    extra: `Demand: ${fmt(a.W_t, 1)} t/year\nAssignment cost C^A: ${fmt(a.CA_eur)} ${String(kase?.config.currency ?? "")} per year`,
  }))), [kase, sol, colorOf]);

  const fillChart = useMemo(() => ({
    title: { text: "Fill of open sites (inflow ÷ usable capacity u·K)", left: "center", textStyle: { fontSize: 13 } },
    grid: { left: 50, right: 20, top: 60, bottom: 30 },
    xAxis: { type: "category" as const, data: openList.map((o) => `${nm(o.site_id)} ${o.size_id}`) },
    yAxis: { type: "value" as const, max: 100, axisLabel: { formatter: "{value}%" } },
    series: [{ type: "bar" as const, data: openList.map((o) => ({ value: +(100 * o.fill / u).toFixed(1), itemStyle: { color: colorOf.get(o.site_id) } })),
               label: { show: true, position: "top" as const, formatter: "{c}%" } }],
  }), [openList, colorOf, u, nameOf]);

  if (!choices.length) return <Text c="dimmed">No feasible solve in this run.</Text>;
  const recovery = num(cfg.recovery_rate);
  const totalW = (sol?.assignment ?? []).reduce((s, a) => s + a.W_t, 0);
  const files = ["solution.json", "open_sites.csv", "assignment.csv", "costs.csv", "solver.log", "run_meta.json"];

  return (
    <Stack>
      <Group align="flex-end">
        <Select label={<Group gap={4} wrap="nowrap">Solve<HelpButton title="Solve" help={{ what: "Choose one solve of the run (scenario and p) to see its map, costs, open sites and assignment.", used: "Display only; Download gives its files." }} /></Group>} w={520} searchable value={folder} onChange={setFolder}
                data={choices.map((r) => ({ value: r.folder, label: `${label(r.scenario)}, p = ${r.p}: ${fmt(r.total_eur)}` }))} />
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
              <HelpTitle title="Map of the solution" help={{
                what: "Open sites in colour (size of the factory ~ capacity), each node in the colour of its site, and each assignment along its road route (ports and ship legs dashed blue). Hover a route for start, end, road distance and assignment cost; hover a point for its details.",
                used: "Display only. Routes follow the route geometry of Road network where it exists, else straight lines." }} />
              <MapView nodes={nodes} sites={sites} ports={route.usedPorts} lines={route.lines} nodeStyle={nodeStyle} siteStyle={siteStyle} height={520}
                       exportName={`${folder}_map`}
                       legend={<Text size="xs" c="dimmed" mt={4}>Open sites coloured, size of the factory ~ capacity; bins in the colour of their site;
                         road routes; ship legs dashed blue; closed candidates faded. Coordinates and routes from the current case “{run.case}”.</Text>} />
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 5 }}>
              <Card withBorder padding="sm">
                <HelpTitle title={`${label(sol.scenario)}, p = ${sol.p} (${sol.status})`} help={{
                  what: "Costs per year of the chosen solve, its investment, the recovered tonnes (if a recovery rate is set), the solver gap and time, the LP relaxation bound, the second-best layout (if asked for) and the independent checks of the solution (hover).",
                  used: "Total per year = fixed + tolls and sea fares + fuel and CO₂ (objective 1)." }} />
                <Table.ScrollContainer minWidth={380}>
                <Table fz="xs">
                  <Table.Tbody>
                    <Table.Tr><Table.Td>fixed (investment annuity, operation, rent)</Table.Td><Table.Td ta="right">{fmt(sol.costs.fixed_eur)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>tolls + sea fares</Table.Td><Table.Td ta="right">{fmt(sol.costs.tolls_fares_eur)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>fuel + CO₂</Table.Td><Table.Td ta="right">{fmt(sol.costs.fuel_co2_eur)}</Table.Td></Table.Tr>
                    <Table.Tr fw={700}><Table.Td>total per year</Table.Td><Table.Td ta="right">{fmt(sol.costs.total_eur)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>investment of the solution</Table.Td><Table.Td ta="right">{fmt(sol.investment_eur)}{sol.budget_eur != null ? ` (limit ${fmt(sol.budget_eur)})` : ""}</Table.Td></Table.Tr>
                    {Number.isFinite(recovery) && <Table.Tr><Table.Td>recovered (η = {(100 * recovery).toFixed(1)}%)</Table.Td><Table.Td ta="right">{fmt(totalW * recovery)} t/year</Table.Td></Table.Tr>}
                    <Table.Tr><Table.Td>gap</Table.Td><Table.Td ta="right">{sol.gap == null ? "—" : sol.gap.toExponential(1)}</Table.Td></Table.Tr>
                    <Table.Tr><Table.Td>solve time</Table.Td><Table.Td ta="right">{fmt(sol.seconds, 2)} s</Table.Td></Table.Tr>
                    {sol.lp_bound_eur != null && <Table.Tr><Table.Td>LP relaxation bound</Table.Td>
                      <Table.Td ta="right">{fmt(sol.lp_bound_eur)} (−{(100 * (sol.lp_gap ?? 0)).toFixed(2)}%)</Table.Td></Table.Tr>}
                    {sol.second_best && <Table.Tr><Table.Td>second-best layout</Table.Td>
                      <Table.Td ta="right">{sol.second_best.objective == null ? sol.second_best.cause
                        : <>{sol.second_best.open_sites.split(" ").map((x) => { const [s, z] = x.split(":"); return `${nm(s)} ${z}`; }).join(", ")}<br />
                          {fmt(sol.second_best.objective)} (+{fmt(sol.second_best.diff_eur)}, +{(sol.second_best.diff_pct ?? 0).toFixed(2)}%)</>}</Table.Td></Table.Tr>}
                    {sol.checks && sol.checks.length > 0 && <Table.Tr><Table.Td>checks of the solution</Table.Td>
                      <Table.Td ta="right"><Tooltip multiline w={460} label={<Stack gap={2}>{sol.checks.map((c) => <Text key={c.check} size="xs">{c.ok ? "✓" : "✗"} {c.check}{c.detail ? ` — ${c.detail}` : ""}</Text>)}</Stack>}>
                        <Text span size="xs" c={sol.verified ? "green" : "red"} fw={700}>{sol.checks.filter((c) => c.ok).length} / {sol.checks.length} passed</Text></Tooltip></Table.Td></Table.Tr>}
                  </Table.Tbody>
                </Table>
                </Table.ScrollContainer>
              </Card>
              <Card withBorder padding="sm" mt="sm"><HelpTitle title="Fill of open sites" help={{
                what: "Inflow of each open site divided by its usable capacity u·K.", used: "Constraint (7) keeps every bar at or below 100%.", formula: "Σ_j W_j y_ij ≤ u · K_s" }} /><Chart option={fillChart} height={220} name={`${folder}_fill`} /></Card>
            </Grid.Col>
          </Grid>
          <Card withBorder padding="sm">
            <HelpTitle title="Open sites" help={{ what: "The facilities opened by the solution, with their size and use.", used: "Fixed cost per year P1 and capacity constraint (7)." }} />
            <Table.ScrollContainer minWidth={900} maxHeight={360} mt="xs">
            <Table fz="xs" striped stickyHeader>
              <Table.Thead><Table.Tr>
                <Th label="site" help={{ what: "Name of the open site (colour as on the map).", used: "Display." }} />
                <Th label="size" help={{ what: "Size opened at the site.", used: "Gives capacity, investment, operating cost and area." }} />
                <Th right label="capacity t" help={{ what: "Nominal capacity K of the size, t/year.", used: "Constraint (7) with the utilization u." }} />
                <Th right label="inflow t" help={{ what: "Demand of all nodes assigned to the site, t/year.", used: "Must not exceed u·K." }} />
                <Th right label="fill of u·K" help={{ what: "Inflow ÷ usable capacity u·K.", used: "100% = full." }} />
                <Th right label="fixed / year" help={{ what: "Fixed cost per year of this facility.", used: "P1.", formula: "C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i" }} />
                <Th right label="investment" help={{ what: "Investment of this facility (not annualised).", used: "Constraint (9) if a limit is set." }} />
                <Th right label="nodes" help={{ what: "Number of nodes assigned to the site.", used: "Display." }} />
              </Table.Tr></Table.Thead>
              <Table.Tbody>
                {openList.map((o) => (
                  <Table.Tr key={o.site_id}>
                    <Table.Td><span style={{ display: "inline-block", width: 10, height: 10, background: colorOf.get(o.site_id), marginRight: 6 }} />
                      <span title={o.site_id}>{nm(o.site_id)}</span></Table.Td>
                    <Table.Td>{o.size_id}</Table.Td><Table.Td ta="right">{fmt(o.capacity_t)}</Table.Td><Table.Td ta="right">{fmt(o.inflow_t)}</Table.Td>
                    <Table.Td ta="right">{(100 * o.fill / u).toFixed(1)}%</Table.Td><Table.Td ta="right">{fmt(o.fixed_eur)}</Table.Td>
                    <Table.Td ta="right">{fmt(o.investment_eur)}</Table.Td>
                    <Table.Td ta="right">{(sol.assignment ?? []).filter((a) => a.site_id === o.site_id).length}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            </Table.ScrollContainer>
          </Card>
          <Card withBorder padding="sm">
            <HelpTitle title="Assignment" help={{ what: "Each demand node, the site it is assigned to (single assignment) and the cost of that assignment per year.", used: "Assignment cost P2–P4; the sum over all nodes is the variable part of the total cost." }} />
            <Table.ScrollContainer minWidth={1000} maxHeight={420}>
              <Table fz="xs" striped stickyHeader>
                <Table.Thead><Table.Tr>
                  <Th label="node" help={{ what: "Demand node (name).", used: "Display." }} />
                  <Th label="site" help={{ what: "Site that serves the node (name).", used: "Single assignment: all of the demand goes to this site." }} />
                  <Th right label="demand t" help={{ what: "Annual quantity W_j of the node.", used: "Trips P2 and litres P3." }} />
                  <Th right label="distance km" help={{ what: "Road distance one way (road parts only for a pair with a ship).", used: "Litres P3." }} />
                  <Th right label="trips" help={{ what: "Trips per year T_j.", used: "P2.", formula: "T_j = ⌈W_j ÷ Q⌉" }} />
                  <Th label="ship" help={{ what: "yes = the pair uses sea legs.", used: "Fares f_ij in P4." }} />
                  <Th right label="tolls + fares" help={{ what: "Tolls and sea fares per year, both ways.", used: "P4.", formula: "2 T_j (τ_ij + f_ij)" }} />
                  <Th right label="fuel + CO₂" help={{ what: "Fuel and CO₂ cost per year.", used: "P3 and P4.", formula: "L_ij (C^D + e^D c_CO2 ÷ 1000)" }} />
                  <Th right label="C^A / year" help={{ what: "Assignment cost per year of the node at this site.", used: "Objective (1).", formula: "C^A_ij = 2 T_j (τ_ij + f_ij) + L_ij (C^D + e^D c_CO2 ÷ 1000)" }} />
                </Table.Tr></Table.Thead>
                <Table.Tbody>
                  {(sol.assignment ?? []).map((a) => (
                    <Table.Tr key={a.node_id}>
                      <Table.Td title={a.node_id}>{nm(a.node_id)}</Table.Td>
                      <Table.Td title={a.site_id}>{nm(a.site_id)}</Table.Td><Table.Td ta="right">{fmt(a.W_t, 1)}</Table.Td><Table.Td ta="right">{fmt(a.d_km, 1)}</Table.Td>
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
    <>
    <HelpTitle title="Runs of this workspace" help={{
      what: "Every run with its date, case, scenarios, values of p, status, number of solves and version of the tool; the current run is in bold.",
      used: "Open shows the comparison and the solutions of an earlier run; its files stay in the runs folder of the workspace." }} />
    <Table.ScrollContainer minWidth={900} maxHeight={520}>
    <Table fz="xs" striped highlightOnHover stickyHeader>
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
    </Table.ScrollContainer>
    </>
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
  const [kase, setKase] = useState<CaseData | null>(null);
  useEffect(() => { if (run) api.getCase(run.case).then(setKase).catch(() => setKase(null)); }, [run]);
  const currency = String(kase?.config.currency ?? "");
  // scenarios are shown by their changes in English, without codes
  const descOf = useMemo(() => new Map((run?.rows ?? []).map((r) => [r.scenario, r.description ?? ""])), [run]);
  const label = useCallback((s: string) => scenarioText(s, kase, descOf.get(s)), [kase, descOf]);
  // "S05:Z75 S28:Z100" -> "ΘΕΣΣΑΛΟΝΙΚΗΣ Z75, ΑΣΠΡΟΠΥΡΓΟΣ Z100" with the site names of the case
  const layout = useCallback((s: string | null | undefined) => {
    const names = new Map((kase?.tables.sites ?? []).map((r) => [String(r.site_id), String(r.name ?? r.site_id)]));
    return (s ?? "").split(" ").filter(Boolean).map((x) => { const [id, z] = x.split(":"); return `${names.get(id) ?? id} ${z ?? ""}`.trim(); }).join(", ");
  }, [kase]);

  return (
    <Stack>
      <Group gap={6}><Title order={3}>Results</Title><HelpButton title="Results" help={{
        what: "Comparison: base case by p, scenarios, sorted costs and tornado. Solution: map and tables of one solve. Previous runs: all runs of the workspace.",
        used: "Each run is stored with its inputs' hashes, so it can be opened again later." }} /></Group>
      {run && <Text size="sm" c="dimmed">Run of {run.created?.replace("T", " ") ?? run.id} on the case “{run.case}”: {run.status}, {run.rows?.length ?? 0} solves</Text>}
      {error && <Alert color="red">{error}</Alert>}
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="comparison" disabled={!run?.rows}>Comparison</Tabs.Tab>
          <Tabs.Tab value="solution" disabled={!run?.rows}>Solution</Tabs.Tab>
          <Tabs.Tab value="runs">Previous runs</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="comparison" pt="md">{run?.rows && <Comparison runId={run.id} rows={run.rows} currency={currency} label={label} layout={layout} />}</Tabs.Panel>
        <Tabs.Panel value="solution" pt="md">{run?.rows && tab === "solution" && <SolutionView key={run.id} run={run} rows={run.rows} label={label} />}</Tabs.Panel>
        <Tabs.Panel value="runs" pt="md">
          {tab === "runs" && <PreviousRuns current={runId} open={(id) => { setRunId(id); setTab("comparison"); }} />}
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
