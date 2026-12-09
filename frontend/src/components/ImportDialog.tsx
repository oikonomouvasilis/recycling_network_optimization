import { Alert, Button, FileInput, Group, Modal, Select, Stack, Table, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api } from "../api";
import { useCase } from "../state";
import { COLUMNS, type FilePreview, type Row, type TableName } from "../types";

interface Props {
  table: TableName;
  opened: boolean;
  onClose: () => void;
  /** Store the file as an alternative for a `file:<table>` scenario instead of replacing the table. */
  asScenario?: boolean;
  onScenarioFile?: (file: string) => void;
}

const OPTIONAL = new Set(["region", "rent_eur_m2_month", "active", "node_id", "site_id", "port_id", "description"]);

/** Upload CSV/XLSX, map the user's columns to the schema, import (UI-F2: column mapping step). */
export function ImportDialog({ table, opened, onClose, asScenario = false, onScenarioFile }: Props) {
  const { name, reload } = useCase();
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!opened) { setFile(null); setPreview(null); setSheet(null); setError(null); }
  }, [opened]);

  useEffect(() => {
    if (!file) return;
    setError(null);
    api.previewFile(file, sheet ?? undefined).then((p) => {
      setPreview(p);
      const auto: Record<string, string> = {};
      for (const col of COLUMNS[table]) {
        const hit = p.columns.find((c) => c.trim().toLowerCase() === col.toLowerCase());
        if (hit) auto[col] = hit;
      }
      setMapping(auto);
    }).catch((e) => setError(String(e.message ?? e)));
  }, [file, sheet, table]);

  const required = COLUMNS[table].filter((c) => !OPTIONAL.has(c));
  const missing = required.filter((c) => !mapping[c]);

  const run = async () => {
    if (!file || !name) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.importTable(name, table, file, mapping, sheet ?? undefined, asScenario);
      if (asScenario && r.file) onScenarioFile?.(r.file);
      if (!asScenario) await reload();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} size="xl"
           title={asScenario ? `Alternative ${table} file for a scenario` : `Import ${table}`}>
      <Stack>
        <Text size="sm">CSV (comma or semicolon; decimal point or comma) or XLSX.
          {asScenario ? " The file is stored for a scenario; the base table does not change." : " The table is replaced."}</Text>
        <FileInput label="File" accept=".csv,.txt,.xlsx,.xlsm" value={file} onChange={setFile} clearable />
        {preview?.sheets && (
          <Select label="Sheet" data={preview.sheets} value={sheet ?? preview.sheets[0]} onChange={setSheet} />
        )}
        {preview && (
          <>
            <Text size="sm" c="dimmed">{preview.n_rows} rows · decimal mark “{preview.decimal}”</Text>
            <Table withTableBorder striped>
              <Table.Thead><Table.Tr><Table.Th>Field</Table.Th><Table.Th>Column in your file</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {COLUMNS[table].map((col) => (
                  <Table.Tr key={col}>
                    <Table.Td>{col}{OPTIONAL.has(col) ? <Text span size="xs" c="dimmed"> (optional)</Text> : null}</Table.Td>
                    <Table.Td>
                      <Select size="xs" clearable placeholder="—" data={preview.columns} value={mapping[col] ?? null}
                              onChange={(v) => setMapping((m) => { const n = { ...m }; if (v) n[col] = v; else delete n[col]; return n; })} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <PreviewRows rows={preview.rows.slice(0, 5)} columns={preview.columns} />
          </>
        )}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button onClick={run} loading={busy} disabled={!preview || missing.length > 0}>
            {missing.length ? `Map: ${missing.join(", ")}` : "Import"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function PreviewRows({ rows, columns }: { rows: Row[]; columns: string[] }) {
  return (
    <Table.ScrollContainer minWidth={400}>
      <Table fz="xs" withTableBorder>
        <Table.Thead><Table.Tr>{columns.map((c) => <Table.Th key={c}>{c}</Table.Th>)}</Table.Tr></Table.Thead>
        <Table.Tbody>
          {rows.map((r, k) => (
            <Table.Tr key={k}>{columns.map((c) => <Table.Td key={c}>{String(r[c] ?? "")}</Table.Td>)}</Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
