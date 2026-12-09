import { Button, Group, Menu, Text } from "@mantine/core";
import { AllCommunityModule, ModuleRegistry, type ColDef, type GridApi, type GridReadyEvent } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { useCallback, useMemo, useRef, useState, type ClipboardEvent } from "react";
import { api } from "../api";
import { useCase } from "../state";
import { COLUMNS, NUMERIC, type Row, type TableName } from "../types";
import { ImportDialog } from "./ImportDialog";

ModuleRegistry.registerModules([AllCommunityModule]);

interface Props {
  table: TableName;
  height?: number | string;
  columnLabels?: Record<string, string>;
  extraColumns?: ColDef[];
}

function parseCell(col: string, text: string): string | number | null {
  const t = text.trim();
  if (!NUMERIC.has(col)) return t;
  if (t === "") return null;
  // accept "1.234,5" and "1,234.5" and "1234,5"
  let s = t.replace(/\s/g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : t;   // keep the text so the user sees the bad value; saving reports it
}

/** Editable table of one input file, with paste from spreadsheets, import and export. */
export function DataTable({ table, height = 420, columnLabels = {}, extraColumns = [] }: Props) {
  const { name, data, setTable } = useCase();
  const rows: Row[] = useMemo(() => data?.tables[table] ?? [], [data, table]);
  const gridApi = useRef<GridApi<Row> | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const cols = COLUMNS[table];

  const columnDefs = useMemo<ColDef<Row>[]>(() => [
    ...cols.map((c): ColDef<Row> => ({
      field: c,
      headerName: columnLabels[c] ?? c,
      editable: true,
      type: NUMERIC.has(c) ? "numericColumn" : undefined,
      valueParser: (p) => parseCell(c, String(p.newValue ?? "")),
      cellClassRules: { "cell-bad": (p) => NUMERIC.has(c) && p.value != null && p.value !== "" && typeof p.value !== "number" },
    })),
    ...(extraColumns as ColDef<Row>[]),
  ], [cols, columnLabels, extraColumns]);

  const commit = useCallback(() => {
    const out: Row[] = [];
    gridApi.current?.forEachNode((n) => n.data && out.push({ ...n.data }));
    setTable(table, out);
  }, [setTable, table]);

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const g = gridApi.current;
    if (!g || g.getEditingCells().length) return;          // normal paste inside an editor
    const focus = g.getFocusedCell();
    const text = e.clipboardData.getData("text/plain");
    if (!focus || !text) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").split("\n").filter((l, k, a) => l !== "" || k < a.length - 1);
    const displayed = g.getAllDisplayedColumns().map((c) => c.getColId()).filter((c) => cols.includes(c));
    const start = displayed.indexOf(focus.column.getColId());
    if (start < 0) return;
    const current: Row[] = [];
    g.forEachNode((n) => n.data && current.push({ ...n.data }));
    lines.forEach((line, k) => {
      const r = focus.rowIndex + k;
      while (current.length <= r) current.push(Object.fromEntries(cols.map((c) => [c, null])));
      line.split("\t").forEach((cell, j) => {
        const col = displayed[start + j];
        if (col) current[r][col] = parseCell(col, cell);
      });
    });
    setTable(table, current);
  };

  const addRow = () => setTable(table, [...rows, Object.fromEntries(cols.map((c) => [c, null]))]);
  const deleteSelected = () => {
    const sel = new Set(gridApi.current?.getSelectedNodes().map((n) => n.rowIndex));
    setTable(table, rows.filter((_, k) => !sel.has(k)));
  };

  return (
    <div>
      <Group gap="xs" mb="xs">
        <Button size="xs" variant="light" onClick={addRow}>Add row</Button>
        <Button size="xs" variant="light" color="red" disabled={!selected} onClick={deleteSelected}>
          Delete {selected ? `(${selected})` : ""}
        </Button>
        <Button size="xs" variant="light" onClick={() => setImportOpen(true)}>Import file…</Button>
        <Menu>
          <Menu.Target><Button size="xs" variant="default" disabled={!name}>Export</Button></Menu.Target>
          <Menu.Dropdown>
            <Menu.Item component="a" href={name ? api.exportUrl(name, table, "csv") : undefined}>CSV</Menu.Item>
            <Menu.Item component="a" href={name ? api.exportUrl(name, table, "xlsx") : undefined}>XLSX</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        <Text size="xs" c="dimmed">{rows.length} rows · paste from a spreadsheet into the focused cell · export uses the last saved version</Text>
      </Group>
      <div style={{ height }} onPaste={onPaste}>
        <AgGridReact<Row>
          rowData={rows}
          columnDefs={columnDefs}
          defaultColDef={{ flex: 1, minWidth: 90, sortable: true, filter: true, resizable: true }}
          rowSelection={{ mode: "multiRow", enableClickSelection: false }}
          onGridReady={(e: GridReadyEvent<Row>) => { gridApi.current = e.api; }}
          onCellValueChanged={commit}
          onSelectionChanged={() => setSelected(gridApi.current?.getSelectedNodes().length ?? 0)}
          stopEditingWhenCellsLoseFocus
        />
      </div>
      <ImportDialog table={table} opened={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
