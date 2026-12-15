// Step 7 of 9: Price index (price_index.csv). Every money amount of the case has a price year; the tool converts it
// to the base price year with amount * index(base year) / index(price year) (prices.py). Only ratios are used.
import { Badge, Card, Grid, Group, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { useMemo } from "react";
import { Chart } from "../components/Chart";
import { ChecksBox } from "../components/Checks";
import { HelpButton, HelpTitle } from "../components/Help";
import { DataTable } from "../components/DataTable";
import { num } from "../components/MapView";
import { TableSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";
import type { Row, TableName } from "../types";

const USES: { table: TableName; label: string }[] = [
  { table: "capex", label: "investments" },
  { table: "sizes", label: "operating costs" },
  { table: "road", label: "tolls" },
  { table: "sea_legs", label: "sea fares" },
];

/** Price index (UI-F7): one index for all money amounts; any scale, only ratios are used. */
export function PriceIndexPage() {
  const { data, setNote } = useCase();
  const rows: Row[] = useMemo(() => data?.tables.price_index ?? [], [data]);
  const base = num(data?.config.base_price_year);
  const notes = (data?.config.notes as Record<string, string> | null) ?? {};

  const value = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of rows) if (Number.isFinite(num(r.year)) && Number.isFinite(num(r.index))) m.set(num(r.year), num(r.index));
    return m;
  }, [rows]);

  const inUse = useMemo(() => {
    const m = new Map<number, { labels: Set<string>; n: number }>();
    for (const u of USES) {
      for (const r of data?.tables[u.table] ?? []) {
        const y = num(r.price_year);
        if (!Number.isFinite(y)) continue;
        const e = m.get(y) ?? { labels: new Set<string>(), n: 0 };
        e.labels.add(u.label);
        e.n += 1;
        m.set(y, e);
      }
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [data]);

  const chart = useMemo(() => {
    const pts = [...value.entries()].sort((a, b) => a[0] - b[0]);
    return {
      grid: { left: 50, right: 20, top: 20, bottom: 30 },
      tooltip: { trigger: "axis" as const },
      xAxis: { type: "category" as const, data: pts.map((p) => String(p[0])) },
      yAxis: { type: "value" as const, scale: true },
      series: [{ type: "line" as const, data: pts.map((p) => p[1]), symbolSize: 6,
                 markLine: Number.isFinite(base) ? { symbol: "none", data: [{ xAxis: String(base) }], label: { formatter: "base year" } } : undefined }],
    };
  }, [value, base]);

  if (!data) return null;
  const bi = value.get(base);
  const allBase = inUse.every(([y]) => y === base);

  return (
    <Stack>
      <Title order={3}>Price index</Title>
      <Text size="sm" c="dimmed">Converts every money amount to prices of the base year ({Number.isFinite(base) ? base : "—"}):
        amount × index(base year) ÷ index(price year). Any scale works, because only ratios are used. A missing year is an error;
        there is no interpolation. One index for all amounts.</Text>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 5 }}>
          <HelpTitle title="Index values" help={{
            what: "One row per year: the value of a price index (e.g. HICP, annual average). Any scale, e.g. base year = 100; only ratios are used. Use final values: an estimate for a year not yet closed changes the costs when it is revised.",
            used: "Every money amount with a price year other than the base year is multiplied by index(base) ÷ index(price year). Every price year in use must be in the table (no interpolation).",
            formula: "amount in base year = amount × index(base year) ÷ index(price year)" }} />
          <DataTable table="price_index" height={320} columnLabels={{ year: "year", index: "index" }} />
          <TextInput mt="sm" label={<Group gap={4} wrap="nowrap">Name and source of the index<HelpButton title="Name and source of the index" help={{
                       what: "Free text: which index, which country, base, annual or monthly, and where it comes from (e.g. Eurostat prc_hicp_ainr).",
                       used: "Documentation only; shown on Facility sizes and saved in the case. Not used in any calculation." }} /></Group>} placeholder="e.g. HICP, national statistics office"
                     value={notes.price_index ?? ""} onChange={(e) => setNote("price_index", e.currentTarget.value)} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Card withBorder padding="sm">
            <HelpTitle title="Index over time" help={{
              what: "The index values of the table; the dashed line marks the base year of Settings.",
              used: "Display only: a jump or a gap shows a typing error or a missing year." }} />
            {value.size ? <Chart option={chart} height={220} /> : <Text size="sm" c="dimmed">No index values.</Text>}
          </Card>
          <Card withBorder padding="sm" mt="sm">
            <HelpTitle title="Price years in use" help={{
              what: "The price years of the money amounts of the case: which tables use each year, how many rows, and the factor that brings them to the base year.",
              used: "These factors are applied to investments, operating costs, tolls and sea fares before the costs P1 and P4 are computed. A red mark = the year is missing from the index and the run stops.",
              formula: "factor = index(base year) ÷ index(price year)" }} />
            {allBase && <Text size="xs" c="dimmed" mb={4}>All amounts are in the base year: the index is not needed.</Text>}
            <Table fz="xs" striped>
              <Table.Thead><Table.Tr><Table.Th>year</Table.Th><Table.Th>used by</Table.Th><Table.Th ta="right">rows</Table.Th>
                <Table.Th ta="right">factor to {Number.isFinite(base) ? base : "base"}</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {inUse.map(([y, e]) => {
                  const iy = value.get(y);
                  return (
                    <Table.Tr key={y}>
                      <Table.Td>{y}</Table.Td><Table.Td>{[...e.labels].join(", ")}</Table.Td><Table.Td ta="right">{e.n}</Table.Td>
                      <Table.Td ta="right">{bi !== undefined && iy !== undefined ? (bi / iy).toFixed(4)
                        : <Badge size="xs" color="red">{iy === undefined ? "year missing" : "base year missing"}</Badge>}</Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Card>
        </Grid.Col>
      </Grid>
      <Grid>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder padding="sm">
            <HelpTitle title="Sensitivity" help={{
              what: "An alternative index file (e.g. another index or the final values of a revised year). A factor makes no sense here, because only ratios are used.",
              used: "Each alternative you switch on becomes a scenario of the run (screen 8); the base case is not changed." }} />
            <TableSensitivity label="price index (alternative index only)" params={["file:price_index"]} fileTable="price_index"
                              factors={false} />
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <ChecksBox prefixes={["schema.price_index", "empty.price_index", "prices."]} help={{
            what: "Checks of the saved case: columns of the index, positive values, one row per year, every price year in use and the base year present.",
            used: "An error stops the run; a warning is shown but the run goes on." }} />
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
