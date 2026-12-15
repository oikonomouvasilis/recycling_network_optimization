// Step 8 of 9: Scenarios & run.
// - all scenarios of scenarios.csv together: switch them on or off, label them, combine several into one
// - run plan: every scenario x p with the infeasibility found before solving (POST /api/runs/plan)
// - run: one batch in the background on the server; progress arrives as server-sent events and is shown here;
//   the files go to <workspace>/runs/<run id>/ (one folder per scenario and p, plus the summary)
import { Accordion, ActionIcon, Alert, Anchor, Badge, Button, Card, Checkbox, Group, NumberInput, Progress, Stack, Switch, Table,
         Text, TextInput, Title } from "@mantine/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { ChecksBox } from "../components/Checks";
import { DataTable } from "../components/DataTable";
import { HelpButton, HelpTitle } from "../components/Help";
import { describeChange, layoutText, scenarioText } from "../scenarioText";
import { useCase } from "../state";
import type { Row, RunMeta, RunPlan, SummaryRow } from "../types";

export type ScreenId = "settings" | "nodes" | "sites" | "sizes" | "road" | "sea" | "index" | "scenarios" | "results";

/** Screen where a scenario parameter is defined. */
function origin(param: string): { screen: ScreenId; label: string } {
  const p = param.toLowerCase();
  if (p === "demand_multiplier" || p.startsWith("multiplier:nodes.") || p === "file:nodes") return { screen: "nodes", label: "Demand nodes" };
  if (p.startsWith("multiplier:sites.") || p === "file:sites") return { screen: "sites", label: "Candidate sites" };
  if (p.startsWith("multiplier:capex.") || p.startsWith("multiplier:sizes.") || p.startsWith("capex_life_years:")
      || p === "file:capex" || p === "file:sizes") return { screen: "sizes", label: "Facility sizes" };
  if (p.startsWith("multiplier:road.") || p === "file:road") return { screen: "road", label: "Road network" };
  if (p === "sea_fare_multiplier" || p.startsWith("multiplier:sea_") || p.startsWith("file:sea_") || p === "file:ports")
    return { screen: "sea", label: "Sea transport" };
  if (p === "file:price_index") return { screen: "index", label: "Price index" };
  return { screen: "settings", label: "Settings" };
}

const fmt = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("en", { maximumFractionDigits: d });

interface Props { goTo: (s: ScreenId) => void; openResults: (runId: string) => void }

/** Scenarios & run (UI-F8): all scenarios together, run plan with pre-check, run with progress. */
export function ScenariosPage({ goTo, openResults }: Props) {
  const { name, data, dirty, setTable } = useCase();
  const rows: Row[] = useMemo(() => data?.tables.scenarios ?? [], [data]);
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) m.set(String(r.scenario_id), [...(m.get(String(r.scenario_id)) ?? []), r]);
    return [...m.entries()];
  }, [rows]);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const isActive = (rs: Row[]) => rs.every((r) => r.active === null || r.active === undefined || r.active === "" || Number(r.active) !== 0);
  const setActive = (id: string, on: boolean) =>
    setTable("scenarios", rows.map((r) => (String(r.scenario_id) === id ? { ...r, active: on ? null : 0 } : r)));
  const setDescription = (id: string, text: string) => {
    let first = true;
    setTable("scenarios", rows.map((r) => {
      if (String(r.scenario_id) !== id) return r;
      const out = { ...r, description: first ? text : "" };
      first = false;
      return out;
    }));
  };
  const remove = (id: string) => setTable("scenarios", rows.filter((r) => String(r.scenario_id) !== id));
  const combine = () => {
    const ids = groups.map(([id]) => id).filter((id) => picked.has(id));
    if (ids.length < 2) return;
    const params = rows.filter((r) => picked.has(String(r.scenario_id))).map((r) => String(r.parameter));
    if (new Set(params).size !== params.length) return;
    setTable("scenarios", rows.map((r) => (picked.has(String(r.scenario_id)) ? { ...r, scenario_id: ids[0] } : r)));
    setPicked(new Set());
  };
  const pickedParams = rows.filter((r) => picked.has(String(r.scenario_id))).map((r) => String(r.parameter));
  const clash = new Set(pickedParams).size !== pickedParams.length;

  // plan ------------------------------------------------------------------------------------------------
  const [plan, setPlan] = useState<RunPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [timeLimit, setTimeLimit] = useState<number>(600);
  const [secondBest, setSecondBest] = useState(false);
  useEffect(() => {
    if (!name || dirty.size) { setPlan(null); return; }
    setPlanError(null);
    api.planRun({ case: name, scenarios: "all" }).then(setPlan).catch((e) => { setPlan(null); setPlanError(String(e.message ?? e)); });
  }, [name, data, dirty]);

  // run -------------------------------------------------------------------------------------------------
  const [run, setRun] = useState<RunMeta | null>(null);
  const [total, setTotal] = useState(0);
  const [done, setDone] = useState<SummaryRow[]>([]);
  const [current, setCurrent] = useState<string>("");
  const [state, setState] = useState<"idle" | "running" | "done" | "cancelled" | "error">("idle");
  const [runError, setRunError] = useState<string | null>(null);
  const started = useRef<number>(0);
  const source = useRef<EventSource | null>(null);
  useEffect(() => () => source.current?.close(), []);

  const listen = (id: string) => {
    source.current?.close();
    const es = new EventSource(api.eventsUrl(id));
    source.current = es;
    es.addEventListener("start", (e) => { const d = JSON.parse((e as MessageEvent).data); setTotal(d.total); started.current = Date.now(); });
    es.addEventListener("solve_start", (e) => { const d = JSON.parse((e as MessageEvent).data); setCurrent(`${scenarioText(d.scenario, data)}, p = ${d.p}`); });
    es.addEventListener("solve_done", (e) => { const d = JSON.parse((e as MessageEvent).data); setDone((x) => [...x, d.row]); });
    for (const t of ["done", "cancelled", "error"] as const) {
      es.addEventListener(t, (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        setState(t);
        if (t === "error") setRunError(d.message);
        setCurrent("");
        es.close();
      });
    }
    // the stream is refused (404) when the run is not active in this server session: nothing to follow
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) { setState((s) => (s === "running" ? "idle" : s)); setCurrent(""); }
    };
  };

  // Coming back to this screen while a run of this case is going on: follow it again. The event stream
  // replays every event from the start, so the progress and the finished rows are rebuilt.
  useEffect(() => {
    if (!name) return;
    api.runs().then((rs) => {
      const r = rs.find((x) => x.case === name && (x.status === "running" || x.status === "queued"));
      if (r) { setRun(r); setDone([]); setState("running"); listen(r.id); }
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const start = async () => {
    if (!name) return;
    setRunError(null); setDone([]); setTotal(plan?.total ?? 0); setState("running");
    try {
      const r = await api.startRun({ case: name, scenarios: "all", time_limit: timeLimit, second_best: secondBest });
      setRun(r);
      started.current = Date.now();
      listen(r.id);
    } catch (e) {
      setState("error"); setRunError(e instanceof Error ? e.message : String(e));
    }
  };
  const cancel = async () => { if (run) await api.cancelRun(run.id).catch(() => undefined); };

  if (!data) return null;
  const elapsed = state === "running" && started.current ? (Date.now() - started.current) / 1000 : 0;
  const eta = done.length && total > done.length ? (elapsed / done.length) * (total - done.length) : null;
  const ps = Array.isArray(data.config.p) ? (data.config.p as number[]) : [data.config.p];
  const infeasible = plan?.items.filter((i) => i.cause) ?? [];

  return (
    <Stack>
      <Title order={3}>Scenarios & run</Title>
      <Text size="sm" c="dimmed">Scenarios are defined on screens 1–7 with the Sensitivity controls; here they are shown together.
        Each active scenario runs for every p ({ps.join(", ")}). Rows with the same id are applied together (combined scenario).</Text>

      <Card withBorder padding="sm">
        <Group justify="space-between" mb="xs">
          <HelpTitle title={`${groups.length} scenarios · ${groups.filter(([, rs]) => isActive(rs)).length} active`} help={{
            what: "All scenarios of the case. A scenario changes one value of the base case (or several, if rows share an id); it is made with the Sensitivity controls of screens 1–7 or imported from a scenarios file.",
            used: "Each active scenario is solved for every p, next to the base case; the base case itself is not changed. Results compares them on screen 9." }} />
          <Group gap="xs">
            <HelpButton title="Combine selected" help={{
              what: "Tick two or more scenarios and combine them into one scenario that applies all their changes together (e.g. higher diesel and higher CO₂ price).",
              used: "The combined scenario takes the id of the first; scenarios that change the same parameter cannot be combined." }} />
            <Button size="xs" variant="light" disabled={picked.size < 2 || clash} onClick={combine}>Combine selected</Button>
            {clash && <Text size="xs" c="red">the selected scenarios change the same parameter</Text>}
          </Group>
        </Group>
        <Table fz="xs" striped highlightOnHover>
          <Table.Thead><Table.Tr>
            <Table.Th w={30} /><Table.Th>id</Table.Th>
            <Table.Th><Group gap={4} wrap="nowrap">changes<HelpButton title="changes" help={{
              what: "What the scenario changes: the quantity, its base value → the value of the scenario, and the change in %. Hover a line for the parameter as stored in scenarios.csv.",
              used: "Applied to a copy of the base case before the costs P1–P4 are computed." }} /></Group></Table.Th>
            <Table.Th><Group gap={4} wrap="nowrap">description<HelpButton title="description" help={{
              what: "Free text that explains the scenario (e.g. the source of the value). Edit it here.", used: "Shown in the results and the reports only." }} /></Group></Table.Th>
            <Table.Th><Group gap={4} wrap="nowrap">defined on<HelpButton title="defined on" help={{
              what: "The screen where the changed value is defined; click to go there and edit the scenario in its Sensitivity control.", used: "Navigation only." }} /></Group></Table.Th>
            <Table.Th><Group gap={4} wrap="nowrap">active<HelpButton title="active" help={{
              what: "Switched off = the scenario is kept in the file but not solved.", used: "Only active scenarios enter the run plan." }} /></Group></Table.Th>
            <Table.Th w={30} />
          </Table.Tr></Table.Thead>
          <Table.Tbody>
            {groups.map(([id, rs]) => {
              const screens = [...new Map(rs.map((r) => { const o = origin(String(r.parameter)); return [o.screen, o]; })).values()];
              return (
                <Table.Tr key={id}>
                  <Table.Td><Checkbox size="xs" checked={picked.has(id)} aria-label={`select ${id}`}
                                      onChange={(e) => { const on = e.currentTarget.checked; setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; }); }} /></Table.Td>
                  <Table.Td><b>{id}</b></Table.Td>
                  <Table.Td>{rs.map((r, k) => <div key={k} title={`${String(r.parameter)} = ${String(r.value)}`}>{describeChange(String(r.parameter), r.value, data)}</div>)}</Table.Td>
                  <Table.Td><TextInput size="xs" defaultValue={rs.map((r) => String(r.description ?? "")).filter(Boolean).join("; ")}
                                       key={`${id}-${rs.length}`} onBlur={(e) => setDescription(id, e.currentTarget.value)} /></Table.Td>
                  <Table.Td>{screens.map((o) => <Anchor key={o.screen} size="xs" mr={6} onClick={() => goTo(o.screen)}>{o.label}</Anchor>)}</Table.Td>
                  <Table.Td><Switch size="xs" checked={isActive(rs)} onChange={(e) => setActive(id, e.currentTarget.checked)} aria-label={`active ${id}`} /></Table.Td>
                  <Table.Td><ActionIcon size="sm" variant="subtle" color="red" aria-label={`remove ${id}`} onClick={() => remove(id)}>×</ActionIcon></Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
        {!groups.length && <Text size="sm" c="dimmed">No scenarios. Use the Sensitivity controls on screens 1–7, or import a scenarios file below.</Text>}
        <Accordion mt="xs" variant="contained">
          <Accordion.Item value="raw">
            <Accordion.Control><Group gap={6}><Text size="sm">scenarios.csv (all rows; import and export for other cases)</Text><HelpButton title="scenarios.csv" help={{
              what: "The scenarios file itself: one row per change (scenario_id, parameter, value, description). Rows with the same scenario_id are applied together.",
              used: "Import a file to reuse scenarios from another case; export to edit them in a spreadsheet." }} /></Group></Accordion.Control>
            <Accordion.Panel><DataTable table="scenarios" height={260} /></Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </Card>

      <Card withBorder padding="sm">
        <HelpTitle title="Run plan" help={{
          what: "The solves of the run: the base case and every active scenario, each for every p of Settings. Before solving, the capacity check of constraint (7) finds the solves that cannot be feasible.",
          used: "Infeasible solves are recorded as results with their cause and are not sent to the solver.",
          formula: "infeasible if p · u · max K < Σ_j W_j" }} />
        {dirty.size > 0 && <Alert color="orange" mb="xs">Save the case first: the plan and the run use the saved files.</Alert>}
        {planError && <Alert color="red" mb="xs">{planError}</Alert>}
        {!plan && !planError && dirty.size === 0 && name && <Text size="sm" c="dimmed">Preparing the run plan…</Text>}
        {plan && (
          <Stack gap={4}>
            <Text size="sm">{plan.total} solves (base + {groups.filter(([, rs]) => isActive(rs)).length} active scenarios × {ps.length} values of p):{" "}
              <b>{plan.to_solve}</b> to solve, {infeasible.length} infeasible before solving</Text>
            {infeasible.length > 0 && (
              <Table fz="xs" withTableBorder>
                <Table.Tbody>
                  {infeasible.map((i) => (
                    <Table.Tr key={`${i.scenario}-${i.p}`}><Table.Td w={300}>{scenarioText(i.scenario, data, i.description)}</Table.Td><Table.Td w={50}>p = {i.p}</Table.Td>
                      <Table.Td><Badge size="xs" color="gray" mr={6}>infeasible</Badge>{i.cause}</Table.Td></Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <Text size="xs" c="dimmed">Infeasible solves are recorded as results with their cause; they are not errors.</Text>
          </Stack>
        )}
        <Group mt="sm" align="flex-end">
          <NumberInput size="xs" w={170} label={<Group gap={4} wrap="nowrap">Time limit per solve (s)<HelpButton title="Time limit per solve" help={{
                         what: "Longest time the solver (HiGHS) may spend on one solve, in seconds.",
                         used: "A solve that reaches the limit returns its best solution with the remaining gap; its status is not optimal." }} /></Group>} min={1} value={timeLimit}
                       onChange={(v) => setTimeLimit(Number(v) || 600)} />
          <Checkbox size="xs" mb={6} checked={secondBest} onChange={(e) => setSecondBest(e.currentTarget.checked)}
                    label={<Group gap={4} wrap="nowrap">Also find the second-best layout<HelpButton title="Second-best layout" help={{
                      what: "After each optimal solve, solve once more with the optimal layout (its open sites with their sizes) excluded, and report the best other layout and how much more it costs per year.",
                      used: "Shows how robust the choice of sites is: a small difference means another layout is almost as good. Doubles the number of solves.",
                      formula: "Σ x_is over the optimal (i, s) ≤ p − 1" }} /></Group>} />
          <Button onClick={start} disabled={!plan || dirty.size > 0 || state === "running"} loading={state === "running"}>Run</Button>
          {state === "running" && <Button variant="default" color="red" onClick={cancel}>Stop</Button>}
          {run && state !== "running" && state !== "idle" && done.length > 0 &&
            <Button variant="light" onClick={() => openResults(run.id)}>Open results</Button>}
        </Group>
      </Card>

      {state !== "idle" && (
        <Card withBorder padding="sm">
          <Group justify="space-between" mb={4}>
            <Text size="sm" fw={500}>{state === "running" ? `Solving ${current}` : state === "done" ? "Finished" : state === "cancelled" ? "Stopped" : "Error"}</Text>
            <Text size="xs" c="dimmed">{done.length} of {total} solves{eta !== null ? `, about ${Math.ceil(eta)} s left` : ""}</Text>
          </Group>
          <Progress value={total ? (100 * done.length) / total : 0} animated={state === "running"} />
          {runError && <Alert color="red" mt="xs">{runError}</Alert>}
          {state === "cancelled" && <Text size="xs" c="dimmed" mt={4}>The solve in progress was finished; the rest were not started.</Text>}
          <Table fz="xs" mt="xs" striped>
            <Table.Thead><Table.Tr><Table.Th>scenario</Table.Th><Table.Th>p</Table.Th><Table.Th>status</Table.Th>
              <Table.Th ta="right">total cost / year</Table.Th><Table.Th>open sites</Table.Th><Table.Th ta="right">s</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {[...done].reverse().slice(0, 12).map((r) => (
                <Table.Tr key={`${r.scenario}-${r.p}`}>
                  <Table.Td>{scenarioText(r.scenario, data, r.description)}</Table.Td><Table.Td>{r.p}</Table.Td>
                  <Table.Td><Badge size="xs" color={r.status === "optimal" ? "green" : r.status === "infeasible" ? "gray" : "yellow"}>{r.status}</Badge></Table.Td>
                  <Table.Td ta="right">{fmt(r.total_eur)}</Table.Td><Table.Td>{r.open_sites ? layoutText(r.open_sites, data) : r.cause}</Table.Td>
                  <Table.Td ta="right">{fmt(r.seconds, 2)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      )}
      <ChecksBox prefixes={["scenarios.", "schema.scenarios", "empty.scenarios", "config.p", "capacity."]} help={{
        what: "Checks of the saved case for the run: scenarios file, recognised parameters, the values of p, and whether the demand fits the capacity.",
        used: "An error stops the run; a warning or info is shown but the run goes on." }} />
    </Stack>
  );
}
