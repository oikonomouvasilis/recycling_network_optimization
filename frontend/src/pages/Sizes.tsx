// Step 4 of 9: Facility sizes (sizes.csv) and their investments (capex.csv).
// - sizes: capacity K_s -> (5), (7); annual operating cost C^OP_s and floor area A_s -> fixed cost (P1)
// - capex: amount C^EQ_sm and life N_m of each component -> annuity CRF(r, N_m) * C^EQ_sm (P1); the sum is the
//   investment of the size, used in the budget (9) and reported with every solution
// The fixed cost per size is previewed with the server (POST /preview/sizes) from the unsaved screen.
import { ActionIcon, Alert, Button, Card, Grid, Group, NumberInput, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Chart } from "../components/Chart";
import { ChecksBox } from "../components/Checks";
import { DataTable } from "../components/DataTable";
import { MatrixGrid, type Cell } from "../components/MatrixGrid";
import { ScalarSensitivity, TableSensitivity } from "../components/Sensitivity";
import { HelpTitle } from "../components/Help";
import { useCase } from "../state";
import type { Row, SizePreview } from "../types";

const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en", { maximumFractionDigits: d }) : "—");

/** The single year of a table's price_year column, or null if empty or mixed. */
function commonYear(rows: Row[]): { year: number | null; mixed: boolean } {
  const ys = [...new Set(rows.map((r) => r.price_year).filter((y) => y !== null && y !== ""))];
  return { year: ys.length === 1 ? Number(ys[0]) : null, mixed: ys.length > 1 };
}

function YearInput({ label, rows, onSet }: { label: string; rows: Row[]; onSet: (y: number | null) => void }) {
  const { year, mixed } = commonYear(rows);
  return (
    <NumberInput size="xs" w={190} label={label} value={year ?? ""} allowDecimal={false}
                 placeholder={mixed ? "mixed: set one year" : "year"} error={mixed ? "several years in the file" : undefined}
                 onChange={(v) => onSet(v === "" ? null : Number(v))} />
  );
}

/** Facility sizes and investments (UI-F4). */
export function SizesPage() {
  const { name, data, setTable } = useCase();
  const sizes = useMemo(() => data?.tables.sizes ?? [], [data]);
  const capex = useMemo(() => data?.tables.capex ?? [], [data]);
  const sizeIds = useMemo(() => sizes.map((r) => String(r.size_id ?? "")).filter(Boolean), [sizes]);
  const comps = useMemo(() => {
    const out: { name: string; life: number | null }[] = [];
    for (const r of capex) {
      const c = String(r.component ?? "");
      if (c && !out.some((x) => x.name === c)) out.push({ name: c, life: r.life_years == null || r.life_years === "" ? null : Number(r.life_years) });
    }
    return out;
  }, [capex]);
  const capexYear = commonYear(capex).year;

  // capex in long form, rebuilt from the components and the matrix ------------------------------------
  const amount = useCallback((s: string, c: string) => {
    const r = capex.find((x) => x.size_id === s && x.component === c);
    return r ? (r.capex_eur as number | string | null) : null;
  }, [capex]);

  const writeCapex = (cs: { name: string; life: number | null }[], value: (s: string, c: string) => number | string | null,
                      year: number | null = capexYear) =>
    setTable("capex", sizeIds.flatMap((s) => cs.map((c) => ({
      size_id: s, component: c.name, capex_eur: value(s, c.name), life_years: c.life, price_year: year,
    }))));

  const onMatrix = (cells: Cell[]) => {
    const m = new Map(cells.map((x) => [`${x.row}\u0000${x.col}`, x.value]));
    writeCapex(comps, (s, c) => (m.has(`${s}\u0000${c}`) ? m.get(`${s}\u0000${c}`)! : amount(s, c)));
  };

  const renameComp = (k: number, nm: string) => {
    const old = comps[k].name;
    const next = comps.map((c, j) => (j === k ? { ...c, name: nm } : c));
    writeCapex(next, (s, c) => amount(s, c === nm ? old : c));
  };
  const setLife = (k: number, life: number | null) => writeCapex(comps.map((c, j) => (j === k ? { ...c, life } : c)), amount);
  const addComp = () => {
    let k = comps.length + 1;
    while (comps.some((c) => c.name === `component_${k}`)) k++;
    writeCapex([...comps, { name: `component_${k}`, life: null }], amount);
  };
  const removeComp = (k: number) => writeCapex(comps.filter((_, j) => j !== k), amount);

  // live preview (4d) ---------------------------------------------------------------------------------
  const [preview, setPreview] = useState<SizePreview | null>(null);
  useEffect(() => {
    if (!name || !data) return;
    const t = setTimeout(() => {
      api.previewSizes(name, { config: data.config, sizes, capex, price_index: data.tables.price_index ?? null })
        .then(setPreview).catch((e) => setPreview({ ok: false, problems: [String(e.message ?? e)], sizes: [] }));
    }, 400);
    return () => clearTimeout(t);
  }, [name, data, sizes, capex]);

  const chart = useMemo(() => {
    const pts = (preview?.sizes ?? []).map((s) => [s.capacity_t, +s.eur_per_t.toFixed(2), s.size_id]);
    return {
      grid: { left: 60, right: 20, top: 30, bottom: 45 },
      tooltip: { trigger: "item" as const, formatter: (p: unknown) => {
        const v = (p as { value: (number | string)[] }).value;
        return `${v[2]}: ${fmt(Number(v[1]), 2)} per t at ${fmt(Number(v[0]))} t/year`;
      } },
      xAxis: { type: "value" as const, name: "capacity (t/year)", nameLocation: "middle" as const, nameGap: 28, scale: true },
      yAxis: { type: "value" as const, name: `fixed cost per t (${String(data?.config.currency ?? "")})`, scale: true },
      series: [{ type: "line" as const, data: pts, symbolSize: 9, label: { show: true, formatter: (p: unknown) => String((p as { value: (string | number)[] }).value[2]), position: "top" as const } }],
    };
  }, [preview, data]);

  // conversion factor of the investments to the base price year (display only; the solver does the same)
  const priceFactor = useMemo(() => {
    const base = Number(data?.config.base_price_year), from = capexYear;
    const idx = new Map((data?.tables.price_index ?? []).map((r) => [Number(r.year), Number(r.index)]));
    const a = idx.get(base), b = from == null ? undefined : idx.get(from);
    return a && b && from !== base ? { from, to: base, f: a / b } : null;
  }, [data, capexYear]);

  const indexSource = String(((data?.config.notes as Record<string, string> | null) ?? {}).price_index ?? "").trim();

  if (!data) return null;
  const cur = String(data.config.currency ?? "");

  return (
    <Stack>
      <Title order={3}>Facility sizes</Title>
      <Text size="sm" c="dimmed">Discrete sizes with capacity, operating cost and area, and the investment of each size by component.
        Each component has one service life. An empty investment cell is an error: write 0 if a component does not exist for a size.</Text>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Card withBorder padding="sm">
            <Group justify="space-between" align="flex-end" mb="xs">
              <HelpTitle title="Sizes" help={{
                what: "One row per discrete facility size: capacity, annual operating cost and area. The year at the right is the price year of the operating costs.",
                used: "The model opens at most one size per site (constraint 3). Saved as sizes.csv." }} />
              <YearInput label="Price year of operating costs" rows={sizes}
                         onSet={(y) => setTable("sizes", sizes.map((r) => ({ ...r, price_year: y })))} />
            </Group>
            <DataTable table="sizes" height={270} columns={["size_id", "capacity_t", "opex_eur_year", "area_m2"]}
                       fill={{ price_year: commonYear(sizes).year }}
                       columnLabels={{ capacity_t: "capacity (t/year)", opex_eur_year: `opex (${cur}/year)`, area_m2: "area (m²)" }} />
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 5 }}>
          <Card withBorder padding="sm">
            <Group mb="xs"><HelpTitle title="Investment components" help={{
              what: "Parts of the investment with their own service life N_m (e.g. equipment, vehicles, works). A new name is kept when you leave the field.",
              used: "Each component is spread over its service life with the capital recovery factor CRF(r, N_m), r = discount rate of Settings.",
              formula: "CRF(r, N) = r (1 + r)^N ÷ ((1 + r)^N − 1)" }} /></Group>
            <Table fz="xs">
              <Table.Thead><Table.Tr><Table.Th>Component</Table.Th><Table.Th>Service life (years)</Table.Th><Table.Th /></Table.Tr></Table.Thead>
              <Table.Tbody>
                {comps.map((c, k) => (
                  <Table.Tr key={k}>
                    <Table.Td><TextInput size="xs" defaultValue={c.name} key={c.name}
                                         onBlur={(e) => { const v = e.currentTarget.value.trim(); if (v && v !== c.name && !comps.some((x) => x.name === v)) renameComp(k, v); }} /></Table.Td>
                    <Table.Td><NumberInput size="xs" w={90} min={1} allowDecimal={false} value={c.life ?? ""}
                                           onChange={(v) => setLife(k, v === "" ? null : Number(v))} /></Table.Td>
                    <Table.Td><ActionIcon size="sm" variant="subtle" color="red" aria-label="Remove" onClick={() => removeComp(k)}>×</ActionIcon></Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Button size="compact-xs" variant="light" mt="xs" onClick={addComp} disabled={!sizeIds.length}>Add component</Button>
          </Card>
        </Grid.Col>
      </Grid>
      <Card withBorder padding="sm">
        <Group justify="space-between" align="flex-end" mb="xs">
          <HelpTitle title={`Investment per size and component (${cur})`} help={{
            what: "Investment C^EQ_sm of each size in each component, in the price year at the right. An empty cell is an error: write 0 if a component does not exist for a size.",
            used: "Converted to the base price year with the Price index, then turned into an annual cost with CRF (P1).",
            formula: "price × index(base year) ÷ index(price year)" }} />
          <YearInput label="Price year of investments" rows={capex} onSet={(y) => writeCapex(comps, amount, y)} />
        </Group>
        {priceFactor && (
          <Text size="xs" c="dimmed" mb={4}>
            {priceFactor.from} → {priceFactor.to}: × {priceFactor.f.toLocaleString("en", { maximumFractionDigits: 4 })} (Price index).
            {" "}Source of the index: {indexSource || "not given — write it on screen 7 · Price index"}
          </Text>
        )}
        {comps.length && sizeIds.length ? (
          <MatrixGrid rowIds={sizeIds} colIds={comps.map((c) => c.name)} rowHeader="size" get={amount} onChange={onMatrix}
                      height={50 + 42 * sizeIds.length} />
        ) : <Text size="sm" c="dimmed">Add sizes and components first.</Text>}
      </Card>

      <Card withBorder padding="sm">
        <HelpTitle title={`Annual fixed cost per size (live, base year ${String(data.config.base_price_year ?? "—")}, default rent)`} help={{
          what: "The annual fixed cost C^f of each size, computed as you type with the same code as the solver: annuity of the investments, operating cost and rent at the default rent. The chart shows the cost per tonne of capacity.",
          used: "C^f enters the objective (1) for every opened facility. Sites with their own rent have a different rent part.",
          formula: "C^f_is = Σ_m CRF(r, N_m) · C^EQ_sm + C^OP_s + 12 · A_s · ρ_i" }} />
        <Text size="xs" c="dimmed" mb="xs">Same calculation as the solver: C^f = Σ CRF·investment + operating cost + 12·area·rent. Sites with their own rent differ.</Text>
        {preview && !preview.ok && (
          <Alert color="yellow" mb="xs" title="Preview not available">{preview.problems.slice(0, 5).map((p) => <div key={p}>{p}</div>)}</Alert>
        )}
        {preview?.ok && (
          <Grid>
            <Grid.Col span={{ base: 12, lg: 7 }}>
              <Table fz="xs" striped withTableBorder>
                <Table.Thead><Table.Tr>
                  <Table.Th>size</Table.Th><Table.Th ta="right">capacity t</Table.Th><Table.Th ta="right">investment</Table.Th>
                  <Table.Th ta="right">annuity</Table.Th><Table.Th ta="right">opex</Table.Th><Table.Th ta="right">rent</Table.Th>
                  <Table.Th ta="right">C^f / year</Table.Th><Table.Th ta="right">per t</Table.Th>
                </Table.Tr></Table.Thead>
                <Table.Tbody>
                  {preview.sizes.map((s) => (
                    <Table.Tr key={s.size_id}>
                      <Table.Td>{s.size_id}</Table.Td><Table.Td ta="right">{fmt(s.capacity_t)}</Table.Td>
                      <Table.Td ta="right">{fmt(s.investment_eur)}</Table.Td><Table.Td ta="right">{fmt(s.annual_capex_eur)}</Table.Td>
                      <Table.Td ta="right">{fmt(s.opex_eur)}</Table.Td><Table.Td ta="right">{fmt(s.rent_eur)}</Table.Td>
                      <Table.Td ta="right"><b>{fmt(s.Cf_eur)}</b></Table.Td><Table.Td ta="right">{fmt(s.eur_per_t, 2)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 5 }}><Chart option={chart} height={240} /></Grid.Col>
          </Grid>
        )}
      </Card>

      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder padding="sm">
            <Stack gap="sm">
              <HelpTitle title="Sensitivity" help={{
                what: "Changes for scenarios: a factor on all investments or all operating costs, or another service life of a component.",
                used: "Each change you switch on becomes a scenario of the run (screen 8); the base case is not changed." }} />
              <TableSensitivity label="all investments" params={["multiplier:capex.capex_eur"]} fileTable="capex" />
              <TableSensitivity label="all operating costs" params={["multiplier:sizes.opex_eur_year"]} fileTable="sizes" />
              {comps.map((c) => (
                <div key={c.name}>
                  <Text size="xs" fw={500}>Service life: {c.name}</Text>
                  <ScalarSensitivity param={`capex_life_years:${c.name}`} base={c.life} />
                </div>
              ))}
            </Stack>
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <ChecksBox prefixes={["schema.sizes", "schema.capex", "empty.sizes", "empty.capex", "ids.sizes", "capex.", "sizes.",
                                "capacity.", "prices."]} />
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
