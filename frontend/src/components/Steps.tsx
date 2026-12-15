import { Anchor, CloseButton, Group, List, Text, UnstyledButton } from "@mantine/core";
import { useEffect, useState } from "react";
import { api } from "../api";
import { CHECKS_OF, GUIDES, STEPS, TABLES_OF, type Screen } from "../guides";
import { useCase } from "../state";

/** State of one step: done, warning (passes with warnings), error (a failed check), todo (nothing yet), optional. */
export type StepState = "done" | "warning" | "error" | "todo" | "optional";

const LABEL: Record<StepState, string> = {
  done: "complete", warning: "complete, with warnings", error: "has errors", todo: "not done yet", optional: "optional, not used",
};

/** Step states from the checks of the saved case, the tables that hold rows and the runs of the case. */
export function useStepStates(): Record<Screen, StepState> {
  const { name, data, validation } = useCase();
  const [hasRun, setHasRun] = useState(false);
  useEffect(() => {
    if (!name) return;
    api.runs().then((rs) => setHasRun(rs.some((r) => r.case === name && r.status === "done"))).catch(() => setHasRun(false));
  }, [name, validation]);

  const out = {} as Record<Screen, StepState>;
  for (const s of STEPS) {
    const prefixes = CHECKS_OF[s.id];
    const mine = (validation?.checks ?? []).filter((c) => prefixes.some((p) => c.id.startsWith(p)));
    const failed = (lvl: string) => mine.some((c) => !c.ok && c.level === lvl);
    const tables = TABLES_OF[s.id];
    const filled = tables.every((t) => (data?.tables[t as keyof typeof data.tables] ?? []).length > 0);
    if (s.id === "results") out[s.id] = hasRun ? "done" : "todo";
    else if (failed("error")) out[s.id] = "error";
    else if (!filled) out[s.id] = "todo";
    else if (s.id === "sea" && !(data?.tables.sea_legs ?? []).length) out[s.id] = "optional";
    else if (s.id === "scenarios" && !(data?.tables.scenarios ?? []).length) out[s.id] = "optional";
    else out[s.id] = failed("warning") ? "warning" : "done";
  }
  return out;
}

/** The nine steps as one bar: each step is a segment coloured by its state; click to open it. */
export function StepBar({ screen, goTo }: { screen: Screen; goTo: (s: Screen) => void }) {
  const states = useStepStates();
  const ready = STEPS.filter((s) => ["done", "warning", "optional"].includes(states[s.id])).length;
  return (
    <nav className="stepbar" aria-label="Steps of the case">
      <Text size="sm" className="stepbar-count">{ready} of {STEPS.length} steps ready</Text>
      <ol>
        {STEPS.map((s, k) => (
          <li key={s.id} data-state={states[s.id]} data-current={s.id === screen || undefined}>
            <UnstyledButton onClick={() => goTo(s.id)} aria-current={s.id === screen ? "step" : undefined}
                            title={`${s.label}: ${LABEL[states[s.id]]}`}>
              <span className="stepbar-n">{k + 1}</span>
              <span className="stepbar-label">{s.label}</span>
            </UnstyledButton>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Guide at the top of a page: what the page is for and its steps in order. Closing it is remembered. */
export function PageGuide({ screen }: { screen: Screen }) {
  const key = `rno.guide.${screen}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== "closed");
  useEffect(() => { setOpen(localStorage.getItem(key) !== "closed"); }, [key]);
  const g = GUIDES[screen];
  const set = (v: boolean) => { localStorage.setItem(key, v ? "open" : "closed"); setOpen(v); };
  if (!open) return <Anchor component="button" size="xs" onClick={() => set(true)} mb="xs">Show the guide for this page</Anchor>;
  return (
    <section className="guide" aria-label="How to use this page">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Text size="sm" fw={600}>How to use this page: {g.intro}</Text>
        <CloseButton size="sm" aria-label="Hide the guide" onClick={() => set(false)} />
      </Group>
      <List type="ordered" size="sm" spacing={2} mt={4}>
        {g.steps.map((s) => <List.Item key={s}>{s}</List.Item>)}
      </List>
    </section>
  );
}
