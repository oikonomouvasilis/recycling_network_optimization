import { Accordion, Anchor, Button, Card, Collapse, Group, NumberInput, Radio, SegmentedControl, Select, SimpleGrid,
         Stack, Switch, Text, TextInput, Title, Tooltip } from "@mantine/core";
import { useState, type ReactNode } from "react";
import { basemap, DEFAULT_ATTRIBUTION, DEFAULT_TILES, setBasemap } from "../components/MapView";
import { ScalarSensitivity } from "../components/Sensitivity";
import { useCase } from "../state";

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "BGN", "TRY", "JPY", "CNY", "INR", "BRL", "AUD", "CAD"];

interface FieldProps {
  k: string;
  label: string;
  symbol?: string;
  unit?: string;
  help: string;
  scale?: number;            // shown = stored x scale
  min?: number;
  max?: number;
  decimals?: number;
  sensitivity?: boolean;
  children?: ReactNode;
}

function num(v: unknown): number | null {
  return v === null || v === undefined || v === "" ? null : Number(v);
}

/** One single value of config.yaml: number, unit, help, source note and sensitivity (UI-F1, section E). */
function Field({ k, label, symbol, unit, help, scale = 1, min, max, decimals = 6, sensitivity = true, children }: FieldProps) {
  const { data, setConfig, setNote } = useCase();
  const cfg = data!.config;
  const notes = (cfg.notes as Record<string, string> | null) ?? {};
  const [noteOpen, setNoteOpen] = useState(Boolean(notes[k]));
  const value = num(cfg[k]);
  return (
    <Card withBorder padding="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap">
          <Tooltip label={help} multiline w={320} withArrow>
            <Text size="sm" fw={500} style={{ cursor: "help" }}>{label}{symbol ? <Text span c="dimmed"> ({symbol})</Text> : null}</Text>
          </Tooltip>
          <Anchor size="xs" onClick={() => setNoteOpen((o) => !o)}>{notes[k] ? "source ✓" : "source / note"}</Anchor>
        </Group>
        {children ?? (
          <NumberInput value={value === null ? "" : value * scale} min={min} max={max} decimalScale={decimals}
                       rightSection={<Text size="xs" c="dimmed" pr={6}>{unit}</Text>} rightSectionWidth={unit ? Math.max(40, unit.length * 7) : undefined}
                       placeholder="enter a value"
                       onChange={(v) => setConfig({ [k]: v === "" ? null : Number(v) / scale })} />
        )}
        <Collapse expanded={noteOpen}>
          <TextInput size="xs" placeholder="Source or note (saved in config.yaml notes)" value={notes[k] ?? ""}
                     onChange={(e) => setNote(k, e.currentTarget.value)} />
        </Collapse>
        {sensitivity && <ScalarSensitivity param={k} base={value} scale={scale} />}
      </Stack>
    </Card>
  );
}

function PField() {
  const { data, setConfig } = useCase();
  const raw = data!.config.p;
  const list = Array.isArray(raw) ? raw.map(Number) : raw === null || raw === undefined ? [] : [Number(raw)];
  const [mode, setMode] = useState<"range" | "list">("range");
  const lo = list.length ? Math.min(...list) : null;
  const hi = list.length ? Math.max(...list) : null;
  const setRange = (a: number | null, b: number | null) => {
    if (a === null || b === null || b < a) return setConfig({ p: a !== null && b === null ? [a] : list });
    setConfig({ p: Array.from({ length: b - a + 1 }, (_, k) => a + k) });
  };
  return (
    <Stack gap={6}>
      <SegmentedControl size="xs" value={mode} onChange={(v) => setMode(v as "range" | "list")}
                        data={[{ label: "Range", value: "range" }, { label: "List", value: "list" }]} />
      {mode === "range" ? (
        <Group grow>
          <NumberInput label="from" min={1} value={lo ?? ""} onChange={(v) => setRange(v === "" ? null : Number(v), hi)} />
          <NumberInput label="to" min={1} value={hi ?? ""} onChange={(v) => setRange(lo, v === "" ? null : Number(v))} />
        </Group>
      ) : (
        <TextInput placeholder="e.g. 2, 3, 5" defaultValue={list.join(", ")}
                   onBlur={(e) => setConfig({ p: e.currentTarget.value.split(/[,\s;]+/).filter(Boolean).map(Number).filter(Number.isInteger) })} />
      )}
      <Text size="xs" c="dimmed">Solved for p = {list.join(", ") || "—"} (each p separately, exactly p facilities)</Text>
    </Stack>
  );
}

function BudgetField() {
  const { data, setConfig } = useCase();
  const b = num(data!.config.budget_eur);
  return (
    <Stack gap={6}>
      <Radio.Group value={b === null ? "none" : "limit"}
                   onChange={(v) => setConfig({ budget_eur: v === "none" ? null : b ?? 0 })}>
        <Group><Radio value="none" label="No limit" /><Radio value="limit" label="Limit" /></Group>
      </Radio.Group>
      {b !== null && <NumberInput value={b} min={0} thousandSeparator=","
                                  onChange={(v) => setConfig({ budget_eur: v === "" ? 0 : Number(v) })} />}
    </Stack>
  );
}

function Basemap() {
  const [b, setB] = useState(basemap());
  return (
    <Stack gap={6}>
      <TextInput label="Tile URL" value={b.url} onChange={(e) => setB({ ...b, url: e.currentTarget.value })} />
      <TextInput label="Attribution" value={b.attribution} onChange={(e) => setB({ ...b, attribution: e.currentTarget.value })} />
      <Group>
        <Button size="xs" onClick={() => setBasemap(b.url, b.attribution)}>Use</Button>
        <Button size="xs" variant="default" onClick={() => { setB({ url: DEFAULT_TILES, attribution: DEFAULT_ATTRIBUTION }); setBasemap(DEFAULT_TILES, DEFAULT_ATTRIBUTION); }}>OpenStreetMap</Button>
      </Group>
      <Text size="xs" c="dimmed">Stored in this browser, not in the case. OpenStreetMap tiles are for light use; for heavy use choose another provider. Reopen the map to apply.</Text>
    </Stack>
  );
}

export function SettingsPage() {
  const { data, setConfig } = useCase();
  if (!data) return null;
  const cfg = data.config;
  const unitMoney = `${cfg.currency ?? "EUR"} ${cfg.base_price_year ?? ""}`.trim();
  return (
    <Stack>
      <Title order={3}>Settings</Title>
      <Text size="sm" c="dimmed">Single values of the case. Money amounts are in prices of the base year ({String(cfg.base_price_year ?? "—")}). Nothing is filled in by default.</Text>
      <Accordion multiple defaultValue={["case", "network", "facilities", "vehicle", "costs"]} variant="separated">
        <Accordion.Item value="case">
          <Accordion.Control>Case</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 3 }}>
              <Field k="case" label="Case name" help="Free text that names the case." sensitivity={false}>
                <TextInput value={String(cfg.case ?? "")} onChange={(e) => setConfig({ case: e.currentTarget.value })} />
              </Field>
              <Field k="currency" label="Currency" help="ISO 4217 code of all money amounts." sensitivity={false}>
                <Select searchable data={CURRENCIES} value={(cfg.currency as string) ?? null} onChange={(v) => setConfig({ currency: v })} />
              </Field>
              <Field k="base_price_year" label="Base price year" help="All amounts are converted to prices of this year with the price index." decimals={0} sensitivity={false} />
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="network">
          <Accordion.Control>Network</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <Field k="p" label="Numbers of facilities" symbol="p" help="Each p is solved separately with exactly p open facilities." sensitivity={false}>
                <PField />
              </Field>
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="facilities">
          <Accordion.Control>Facilities</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <Field k="utilization" label="Capacity utilization" symbol="u" help="Share of nominal capacity that can be used (0 < u ≤ 1)." min={0} max={1} />
              <Field k="rent_eur_m2_month" label="Rent, default for sites" symbol="ρ" unit={`${unitMoney}/m²/month`} help="Used where a site has no rent of its own." min={0} />
              <Field k="discount_rate" label="Discount rate" symbol="r" unit="%" scale={100} help="Annualizes investment with the capital recovery factor. Shown in %, stored as a decimal." min={0} max={20} />
              <Field k="budget_eur" label="Investment limit" symbol="B" help="Optional limit on total investment (constraint 9)." sensitivity>
                <BudgetField />
              </Field>
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="vehicle">
          <Accordion.Control>Vehicle</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <Field k="payload_t" label="Payload per trip" symbol="Q" unit="t" help="Load used to count trips: T = ⌈W / Q⌉." min={0} />
              <Field k="payload_max_t" label="Maximum net payload" symbol="Qmax" unit="t" help="Payload at which fuel use equals the full-load value." min={0} />
              <Field k="fuel_empty_l_100km" label="Fuel use, empty" symbol="gE" unit="l/100 km" help="Consumption of the empty truck." min={0} />
              <Field k="fuel_full_l_100km" label="Fuel use, full" symbol="gL" unit="l/100 km" help="Consumption at maximum payload." min={0} />
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="costs">
          <Accordion.Control>Costs</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 3 }}>
              <Field k="diesel_eur_l" label="Diesel price" symbol="CD" unit={`${unitMoney}/l`} help="Without taxes that are refunded." min={0} />
              <Field k="co2_kg_per_l" label="CO₂ per litre diesel" symbol="eD" unit="kg/l" help="About 2.64 kg CO₂ per litre." min={0} />
              <Field k="co2_eur_t" label="CO₂ price" symbol="cCO2" unit={`${unitMoney}/t`} help="0 = no CO₂ cost." min={0} />
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="results">
          <Accordion.Control>Results</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 3 }}>
              <Field k="recovery_rate" label="Recovery rate (optional)" symbol="η" unit="%" scale={100} help="Only for reporting recovered tonnes." min={0} max={100} sensitivity={false} />
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="advanced">
          <Accordion.Control>Advanced</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <Card withBorder padding="sm">
                <Text size="sm" fw={500}>Solver</Text>
                <Text size="xs" c="dimmed">HiGHS, optimality gap 0, one thread, seed 0. Time limit is set when running (default 600 s).</Text>
                <Switch mt="xs" size="xs" label="HiGHS (only solver)" checked readOnly />
              </Card>
              <Card withBorder padding="sm"><Text size="sm" fw={500} mb={4}>Map background</Text><Basemap /></Card>
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Stack>
  );
}
