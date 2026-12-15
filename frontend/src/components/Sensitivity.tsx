import { ActionIcon, Button, Group, NumberInput, SegmentedControl, Stack, Switch, Text, TextInput } from "@mantine/core";
import { useMemo, useState } from "react";
import { useCase } from "../state";
import type { Row, TableName } from "../types";
import { downloadTemplate, HelpTitle } from "./Help";
import { ImportDialog } from "./ImportDialog";
import { COLUMNS } from "../types";

/** Scenarios that consist only of rows whose parameter is in `params` (single-parameter variations). */
function ownScenarios(all: Row[], params: string[]): { own: Row[]; combined: string[] } {
  const byId = new Map<string, Row[]>();
  for (const r of all) byId.set(String(r.scenario_id), [...(byId.get(String(r.scenario_id)) ?? []), r]);
  const own: Row[] = [];
  const combined: string[] = [];
  for (const [id, rows] of byId) {
    const mine = rows.filter((r) => params.includes(String(r.parameter)));
    if (!mine.length) continue;
    if (mine.length === rows.length && rows.length === 1) own.push(rows[0]);
    else combined.push(id);
  }
  return { own, combined };
}

function newId(all: Row[], prefix: string): string {
  const used = new Set(all.map((r) => String(r.scenario_id)));
  for (let k = 1; ; k++) {
    const id = `${prefix}_${k}`;
    if (!used.has(id)) return id;
  }
}

interface Variation { id: string; value: number | string; description: string }

interface ScalarProps {
  param: string;          // config key
  base: number | null;    // current base value
  scale?: number;         // shown value = stored value x scale (e.g. 100 for percentages)
}

/** Sensitivity of a single value (section E): percentage changes or alternative values. */
export function ScalarSensitivity({ param, base, scale = 1 }: ScalarProps) {
  const { data, replaceScenarios } = useCase();
  const all = data?.tables.scenarios ?? [];
  const { own, combined } = useMemo(() => ownScenarios(all, [param]), [all, param]);
  const [on, setOn] = useState(own.length > 0);
  const [mode, setMode] = useState<"percent" | "value">("value");
  const items: Variation[] = own.map((r) => ({ id: String(r.scenario_id), value: Number(r.value),
                                               description: String(r.description ?? "") }));

  const write = (next: Variation[]) =>
    replaceScenarios(
      (r) => own.some((o) => o.scenario_id === r.scenario_id),
      next.map((v) => ({ scenario_id: v.id, parameter: param, value: v.value, description: v.description })),
    );

  const add = () => {
    const id = newId(all, param);
    write([...items, { id, value: base ?? 0, description: "" }]);
  };

  return (
    <Stack gap={4}>
      <Switch size="xs" label="Sensitivity" checked={on || own.length > 0}
              onChange={(e) => { setOn(e.currentTarget.checked); if (!e.currentTarget.checked) write([]); }} />
      {(on || own.length > 0) && (
        <Stack gap={4} pl="md">
          <SegmentedControl size="xs" value={mode} onChange={(v) => setMode(v as "percent" | "value")}
                            data={[{ label: "Alternative values", value: "value" }, { label: "% change", value: "percent" }]} />
          {items.map((v, k) => {
            const pct = base ? (Number(v.value) / base - 1) * 100 : null;
            return (
              <Group key={v.id} gap="xs" wrap="nowrap">
                <Text size="xs" w={110} c="dimmed" truncate>{v.id}</Text>
                {mode === "value" ? (
                  <NumberInput size="xs" w={120} value={Number(v.value) * scale} decimalScale={6}
                               onChange={(x) => { const n = [...items]; n[k] = { ...v, value: Number(x) / scale }; write(n); }} />
                ) : (
                  <NumberInput size="xs" w={120} suffix="%" value={pct ?? 0} decimalScale={2} disabled={!base}
                               onChange={(x) => { const n = [...items]; n[k] = { ...v, value: (base ?? 0) * (1 + Number(x) / 100) }; write(n); }} />
                )}
                <Text size="xs" w={70} c="dimmed">{mode === "value" ? (pct === null ? "" : `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`) : `= ${(Number(v.value) * scale).toPrecision(4)}`}</Text>
                <TextInput size="xs" placeholder="label (optional)" value={v.description}
                           onChange={(e) => { const n = [...items]; n[k] = { ...v, description: e.currentTarget.value }; write(n); }} />
                <ActionIcon size="sm" variant="subtle" color="red" aria-label="Remove"
                            onClick={() => write(items.filter((_, j) => j !== k))}>×</ActionIcon>
              </Group>
            );
          })}
          <Group gap="xs">
            <Button size="compact-xs" variant="light" onClick={add} disabled={base === null}>Add variation</Button>
            {combined.length > 0 && <Text size="xs" c="dimmed">Also in combined scenarios: {combined.join(", ")}</Text>}
          </Group>
        </Stack>
      )}
    </Stack>
  );
}

interface TableProps {
  label: string;
  params: string[];             // accepted parameter names (first is written), e.g. multiplier and its alias
  fileTable: TableName;         // table for file:<table>
  extra?: (factor: number) => { parameter: string; value: number }[];   // additional rows in the same scenario
  factors?: boolean;            // false: alternative files only
  files?: boolean;              // false: factors only (e.g. a second control on the same table)
}

/** Sensitivity of a table (section E): factors on a whole column, or alternative files. */
export function TableSensitivity({ label, params, fileTable, extra, factors = true, files = true }: TableProps) {
  const { data, replaceScenarios } = useCase();
  const all = data?.tables.scenarios ?? [];
  const fileParam = `file:${fileTable}`;
  const factorRows = useMemo(() => {
    // scenarios whose first row is a factor in `params` (extra rows written by this control are allowed)
    const ids = new Set(all.filter((r) => params.includes(String(r.parameter))).map((r) => String(r.scenario_id)));
    return all.filter((r) => ids.has(String(r.scenario_id)) && params.includes(String(r.parameter)));
  }, [all, params]);
  const fileRows = files ? all.filter((r) => r.parameter === fileParam) : [];
  const [on, setOn] = useState(factorRows.length + fileRows.length > 0);
  const [uploading, setUploading] = useState(false);
  const fileAdded = (file: string) =>
    replaceScenarios(() => false, [{ scenario_id: newId(all, `file_${fileTable}`), parameter: fileParam, value: file,
                                     description: `alternative ${fileTable} (${file})` }]);

  const writeFactors = (next: Variation[]) => {
    const ids = new Set(factorRows.map((r) => String(r.scenario_id)));
    replaceScenarios(
      (r) => ids.has(String(r.scenario_id)),
      next.flatMap((v) => [
        { scenario_id: v.id, parameter: params[0], value: v.value, description: v.description },
        ...(extra ? extra(Number(v.value)).map((e) => ({ scenario_id: v.id, ...e, description: v.description })) : []),
      ]),
    );
  };
  const items: Variation[] = factorRows.map((r) => ({ id: String(r.scenario_id), value: Number(r.value),
                                                      description: String(r.description ?? "") }));

  return (
    <Stack gap={4}>
      <Switch size="xs" label={`Sensitivity: ${label}`} checked={on || items.length + fileRows.length > 0}
              onChange={(e) => {
                setOn(e.currentTarget.checked);
                if (!e.currentTarget.checked) {
                  writeFactors([]);
                  if (files) replaceScenarios((r) => r.parameter === fileParam, []);
                }
              }} />
      {(on || items.length + fileRows.length > 0) && (
        <Stack gap={4} pl="md">
          {factors && <>
          <HelpTitle size="xs" title="Factor on the whole column" help={{
            what: "A scenario that multiplies every value of the column by the same factor (e.g. × 1.2 = +20%).",
            used: "Each factor is a separate scenario in scenarios.csv; it runs for every p and is compared with the base in Results." }} />
          {items.map((v, k) => (
            <Group key={v.id} gap="xs" wrap="nowrap">
              <Text size="xs" w={110} c="dimmed" truncate>{v.id}</Text>
              <NumberInput size="xs" w={100} prefix="× " value={Number(v.value)} decimalScale={4} step={0.05}
                           onChange={(x) => { const n = [...items]; n[k] = { ...v, value: Number(x) }; writeFactors(n); }} />
              <Text size="xs" w={60} c={Number(v.value) >= 1 ? "red" : "green"}>{`${Number(v.value) >= 1 ? "+" : ""}${((Number(v.value) - 1) * 100).toFixed(1)}%`}</Text>
              <TextInput size="xs" placeholder="label (optional)" value={v.description}
                         onChange={(e) => { const n = [...items]; n[k] = { ...v, description: e.currentTarget.value }; writeFactors(n); }} />
              <ActionIcon size="sm" variant="subtle" color="red" aria-label="Remove"
                          onClick={() => writeFactors(items.filter((_, j) => j !== k))}>×</ActionIcon>
            </Group>
          ))}
          <Button size="compact-xs" variant="light" w="fit-content"
                  onClick={() => writeFactors([...items, { id: newId(all, params[0].replace(/[:.]/g, "_")), value: 1.1, description: "" }])}>
            Add factor
          </Button>
          </>}
          {files && <>
          <HelpTitle size="xs" title="Alternative files" help={{
            what: `A complete ${fileTable} file with other values, used instead of the base file in one scenario.`,
            used: "Download the template (or export the current table), change the values, then upload it. Each file is a separate scenario." }} />
          {fileRows.map((r) => (
            <Group key={String(r.scenario_id)} gap="xs">
              <Text size="xs" w={110} c="dimmed">{String(r.scenario_id)}</Text>
              <Text size="xs">{String(r.value)}</Text>
              <ActionIcon size="sm" variant="subtle" color="red" aria-label="Remove"
                          onClick={() => replaceScenarios((x) => x.scenario_id === r.scenario_id, [])}>×</ActionIcon>
            </Group>
          ))}
          <Group gap="xs">
            <Button size="compact-xs" variant="light" onClick={() => setUploading(true)}>Upload alternative file</Button>
            <Button size="compact-xs" variant="subtle" onClick={() => downloadTemplate(fileTable, COLUMNS[fileTable])}>Template (CSV)</Button>
          </Group>
          </>}
        </Stack>
      )}
      <ImportDialog table={fileTable} opened={uploading} onClose={() => setUploading(false)} asScenario onScenarioFile={fileAdded} />
    </Stack>
  );
}

export { newId };
