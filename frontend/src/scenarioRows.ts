// Pure helpers for the Sensitivity controls: which scenario rows a control owns and how an edit rewrites them.
// Kept free of React and of value imports so that `node --test` can run frontend/tests/scenarioRows.test.ts.
import type { Row } from "./types";

/** One scenario made by a Sensitivity control: its id, its value (or factor) and its label. */
export interface Variation { id: string; value: number | string; description: string }

/** An extra row written with each factor (e.g. the default rent next to the factor on all site rents). */
export type Extra = (factor: number) => { parameter: string; value: number }[];

/**
 * Scenarios that touch `params`, split in two:
 * - own: every row of the scenario has a parameter in `allowed`, once each; the control may rewrite it;
 * - combined: the scenario also changes something else; the control leaves it alone (edit it on the Scenarios screen).
 */
export function splitScenarios(all: Row[], params: string[], allowed: string[]): { own: string[]; combined: string[] } {
  const byId = new Map<string, Row[]>();
  for (const r of all) byId.set(String(r.scenario_id), [...(byId.get(String(r.scenario_id)) ?? []), r]);
  const own: string[] = [];
  const combined: string[] = [];
  for (const [id, rows] of byId) {
    const ps = rows.map((r) => String(r.parameter));
    if (!ps.some((p) => params.includes(p))) continue;          // not a scenario of this control
    const onlyOwn = ps.every((p) => allowed.includes(p)) && new Set(ps).size === ps.length
                    && ps.filter((p) => params.includes(p)).length === 1;
    (onlyOwn ? own : combined).push(id);
  }
  return { own, combined };
}

/**
 * Rows that replace a control's own scenarios after an edit. Each new row starts from the row it replaces,
 * so the columns the control does not show (the `active` flag, references such as `v31_ref`) are kept.
 */
export function variationRows(all: Row[], next: Variation[], params: string[], extra?: Extra): Row[] {
  const find = (id: string, test: (p: string) => boolean) =>
    all.find((r) => String(r.scenario_id) === id && test(String(r.parameter)));
  return next.flatMap((v) => {
    const main = find(v.id, (p) => params.includes(p));
    const rows: Row[] = [{ ...main, scenario_id: v.id, parameter: main ? main.parameter : params[0],
                           value: v.value, description: v.description }];
    for (const e of extra ? extra(Number(v.value)) : []) {
      const old = find(v.id, (p) => p === e.parameter);
      rows.push({ ...old, scenario_id: v.id, parameter: e.parameter, value: e.value, description: v.description });
    }
    return rows;
  });
}

/** First free id `<prefix>_<k>` among the scenarios. */
export function newId(all: Row[], prefix: string): string {
  const used = new Set(all.map((r) => String(r.scenario_id)));
  for (let k = 1; ; k++) {
    const id = `${prefix}_${k}`;
    if (!used.has(id)) return id;
  }
}
