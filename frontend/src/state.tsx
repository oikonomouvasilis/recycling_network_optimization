import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";
import type { CaseData, Row, TableName, Validation } from "./types";

interface CaseState {
  name: string | null;
  data: CaseData | null;
  validation: Validation | null;
  dirty: Set<string>;
  busy: boolean;
  error: string | null;
  open: (name: string) => Promise<void>;
  create: (name: string, example?: string) => Promise<void>;
  setConfig: (patch: Record<string, unknown>) => void;
  setNote: (key: string, text: string) => void;
  setTable: (table: TableName, rows: Row[] | null) => void;
  replaceScenarios: (match: (r: Row) => boolean, rows: Row[]) => void;
  save: () => Promise<void>;
  reload: () => Promise<void>;
  setError: (e: string | null) => void;
}

const Ctx = createContext<CaseState | null>(null);

export function useCase(): CaseState {
  const c = useContext(Ctx);
  if (!c) throw new Error("CaseProvider missing");
  return c;
}

export function CaseProvider({ children }: { children: ReactNode }) {
  const [name, setName] = useState<string | null>(null);
  const [data, setData] = useState<CaseData | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guard = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const load = useCallback(async (n: string) => {
    const d = await api.getCase(n);
    setName(n);
    setData(d);
    setDirty(new Set());
    setValidation(await api.validate(n));
  }, []);

  const open = useCallback((n: string) => guard(() => load(n)), [guard, load]);
  const create = useCallback(
    (n: string, example?: string) => guard(async () => {
      await api.createCase(n, example);
      await load(n);
    }),
    [guard, load],
  );

  const mark = (key: string) => setDirty((d) => new Set(d).add(key));

  const setConfig = useCallback((patch: Record<string, unknown>) => {
    setData((d) => (d ? { ...d, config: { ...d.config, ...patch } } : d));
    mark("config");
  }, []);

  const setNote = useCallback((key: string, text: string) => {
    setData((d) => {
      if (!d) return d;
      const notes = { ...((d.config.notes as Record<string, string>) ?? {}) };
      if (text) notes[key] = text;
      else delete notes[key];
      return { ...d, config: { ...d.config, notes: Object.keys(notes).length ? notes : null } };
    });
    mark("config");
  }, []);

  const setTable = useCallback((table: TableName, rows: Row[] | null) => {
    setData((d) => (d ? { ...d, tables: { ...d.tables, [table]: rows } } : d));
    mark(table);
  }, []);

  const replaceScenarios = useCallback((match: (r: Row) => boolean, rows: Row[]) => {
    setData((d) => {
      if (!d) return d;
      const kept = (d.tables.scenarios ?? []).filter((r) => !match(r));
      const all = [...kept, ...rows];
      return { ...d, tables: { ...d.tables, scenarios: all.length ? all : null } };
    });
    mark("scenarios");
  }, []);

  const save = useCallback(
    () => guard(async () => {
      if (!name || !data) return;
      if (dirty.has("config")) await api.saveConfig(name, data.config);
      for (const t of dirty) {
        if (t === "config") continue;
        const rows = data.tables[t as TableName] ?? null;
        await api.saveTable(name, t as TableName, rows);
      }
      await load(name);
    }),
    [guard, load, name, data, dirty],
  );

  const reload = useCallback(() => guard(async () => { if (name) await load(name); }), [guard, load, name]);

  const value = useMemo(
    () => ({ name, data, validation, dirty, busy, error, open, create, setConfig, setNote, setTable,
             replaceScenarios, save, reload, setError }),
    [name, data, validation, dirty, busy, error, open, create, setConfig, setNote, setTable, replaceScenarios,
     save, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
