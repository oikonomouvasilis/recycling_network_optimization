// The application shell: the case bar (open / new / example, checks badge, Save), the list of the 9 steps on the left,
// and the page of the chosen step. Pages edit the case in memory (state.tsx); Save writes it to the workspace.
import { Alert, AppShell, Badge, Button, Center, Drawer, Group, Modal, NavLink, Select, Stack, Table, Text,
         TextInput, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { api } from "./api";
import { LocationsPage } from "./pages/Locations";
import { PriceIndexPage } from "./pages/PriceIndex";
import { ResultsPage } from "./pages/Results";
import { RoadPage } from "./pages/Road";
import { SeaPage } from "./pages/Sea";
import { ScenariosPage } from "./pages/Scenarios";
import { SizesPage } from "./pages/Sizes";
import { SettingsPage } from "./pages/Settings";
import { PageGuide, StepBar } from "./components/Steps";
import { STEPS, type Screen } from "./guides";
import { useCase } from "./state";

const READY = new Set<Screen>(STEPS.map((s) => s.id));

function CaseBar({ onValidation }: { onValidation: () => void }) {
  const st = useCase();
  const [cases, setCases] = useState<string[]>([]);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => { api.cases().then((c) => setCases(c.map((x) => x.name))).catch(() => undefined); }, [st.name]);

  const loadExample = async () => {
    // an unchanged copy of the example is opened again; a new copy is made only when all copies were changed
    const copy = await api.exampleCopy("greece").catch(() => ({ name: null }));
    if (copy.name) { if (copy.name !== st.name) await st.open(copy.name); return; }
    const existing = new Set(cases);
    let n = "greece";
    for (let k = 2; existing.has(n); k++) n = `greece-${k}`;
    await st.create(n, "greece");
  };
  const errors = st.validation?.checks.filter((c) => !c.ok && c.level === "error").length ?? 0;
  const warnings = st.validation?.checks.filter((c) => !c.ok && c.level === "warning").length ?? 0;

  return (
    <Group justify="space-between" h="100%" px="md" wrap="nowrap">
      <Group gap="sm" wrap="nowrap">
        <Title order={4} style={{ whiteSpace: "nowrap" }}>Recycling network optimization</Title>
        <Select size="xs" w={200} placeholder="Open a case" data={cases} value={st.name}
                onChange={(v) => v && v !== st.name && st.open(v)} />
        <Button size="xs" variant="default" onClick={() => setNewOpen(true)}>New case</Button>
        <Button size="xs" variant="light" onClick={loadExample}>Load example (Greece)</Button>
      </Group>
      <Group gap="sm" wrap="nowrap">
        {st.validation && (
          <Badge style={{ cursor: "pointer" }} color={errors ? "red" : warnings ? "yellow" : "green"} onClick={onValidation}>
            {errors ? `${errors} errors` : "Valid"}{warnings ? `, ${warnings} warnings` : ""}
          </Badge>
        )}
        <Button size="xs" disabled={!st.dirty.size} loading={st.busy} onClick={st.save}>
          Save{st.dirty.size ? ` (${st.dirty.size})` : ""}
        </Button>
      </Group>
      <Modal opened={newOpen} onClose={() => setNewOpen(false)} title="New empty case">
        <Stack>
          <TextInput label="Name" description="Letters, digits, - and _" value={newName}
                     onChange={(e) => setNewName(e.currentTarget.value)} />
          <Button disabled={!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(newName)}
                  onClick={async () => { await st.create(newName); setNewOpen(false); setNewName(""); }}>Create</Button>
        </Stack>
      </Modal>
    </Group>
  );
}

function ValidationDrawer({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { validation } = useCase();
  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="xl" title="Checks of the saved case">
      <Table fz="xs" striped>
        <Table.Thead><Table.Tr><Table.Th>Check</Table.Th><Table.Th>Result</Table.Th><Table.Th>Detail</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>
          {validation?.checks.map((c) => (
            <Table.Tr key={c.id}>
              <Table.Td>{c.name}</Table.Td>
              <Table.Td>
                <Badge size="xs" color={c.ok ? "green" : c.level === "error" ? "red" : c.level === "warning" ? "yellow" : "gray"}>
                  {c.ok ? (c.level === "info" ? "info" : "pass") : c.level}
                </Badge>
              </Table.Td>
              <Table.Td>{c.detail}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Drawer>
  );
}

export function App() {
  const st = useCase();
  const [screen, setScreen] = useState<Screen>("settings");
  const [checks, setChecks] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const goTo = (s: Screen) => { setScreen(s); window.scrollTo(0, 0); };

  return (
    <AppShell header={{ height: 56 }} navbar={{ width: 220, breakpoint: "sm" }} padding="md">
      <AppShell.Header><CaseBar onValidation={() => setChecks(true)} /></AppShell.Header>
      <AppShell.Navbar p="xs">
        {STEPS.map((s, k) => (
          <NavLink key={s.id} label={s.label} leftSection={<Text span size="sm" c="dimmed" w={14} ta="right">{k + 1}</Text>}
                   active={screen === s.id} disabled={!st.data}
                   description={READY.has(s.id) ? undefined : "coming next"}
                   onClick={() => goTo(s.id)} />
        ))}
      </AppShell.Navbar>
      <AppShell.Main>
        {st.error && <Alert color="red" mb="md" withCloseButton onClose={() => st.setError(null)}>{st.error}</Alert>}
        {!st.data ? (
          <Center h="60vh">
            <Stack align="center" gap="xs">
              <Text>Open a case, create a new one, or load the Greek example.</Text>
              <Text size="sm" c="dimmed">Cases are stored in your workspace folder.</Text>
            </Stack>
          </Center>
        ) : <>
          <StepBar screen={screen} goTo={goTo} />
          <PageGuide screen={screen} />
          {screen === "settings" ? <SettingsPage />
          : screen === "nodes" ? <LocationsPage key="nodes" layer="nodes" />
          : screen === "sites" ? <LocationsPage key="sites" layer="sites" />
          : screen === "sizes" ? <SizesPage />
          : screen === "road" ? <RoadPage />
          : screen === "sea" ? <SeaPage />
          : screen === "index" ? <PriceIndexPage />
          : screen === "scenarios" ? <ScenariosPage goTo={goTo} openResults={(id) => { setRunId(id); goTo("results"); }} />
          : <ResultsPage key={runId ?? "none"} runId={runId} setRunId={setRunId} />}
        </>}
      </AppShell.Main>
      <ValidationDrawer opened={checks} onClose={() => setChecks(false)} />
    </AppShell>
  );
}
