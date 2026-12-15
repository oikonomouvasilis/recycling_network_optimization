import { Button, Group, Menu, Modal, Text } from "@mantine/core";
import { AllCommunityModule, ModuleRegistry, type ColDef, type GridApi, type GridReadyEvent } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { useCallback, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { api } from "../api";
import { useCase } from "../state";
import { COLUMNS, NUMERIC, type Row, type TableName } from "../types";
import { COLUMN_HELP, downloadTemplate, HelpButton } from "./Help";
import { ImportDialog } from "./ImportDialog";

ModuleRegistry.registerModules([AllCommunityModule]);

interface Props {
  table: TableName;
  height?: number | string;
  columnLabels?: Record<string, string>;
  columns?: string[];              // shown columns (default: all of the table)
  fill?: Row;                      // values for hidden columns of new rows
  extraColumns?: ColDef<Row>[];
  toolbar?: ReactNode;             // extra buttons
  importButton?: boolean;
  placeholders?: Record<string, string>;   // shown (dimmed) in empty cells of these columns
  display?: Record<string, (v: unknown) => string | undefined>;   // shown text of a code (e.g. "name (id)"); the cell keeps the code
}

/** A column with this name holds a 1/0 flag and is shown as a checkbox (empty = ticked). */
const FLAG = "active";

export function parseCell(col: string, text: string): string | number | null {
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

/** Display of a number: years and flags as they are, coordinates with 5 decimals, others with thousands separators. */
export function formatCell(col: string, v: unknown): string {
  if (typeof v !== "number") return v === null || v === undefined ? "" : String(v);
  // a year (price_year, year, base_price_year) is shown as it is; amounts per year (opex_eur_year) are not years
  if (col === "year" || col.endsWith("price_year") || col === "active") return String(v);
  if (col === "lat" || col === "lon") return v.toFixed(5);
  if (col.includes("eur")) return v.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // money
  return v.toLocaleString("en", { maximumFractionDigits: 2 });
}

/** Editable table of one input file, with paste from spreadsheets, import and export. */
export function DataTable({ table, height = 420, columnLabels = {}, columns, fill, extraColumns = [],
                            toolbar, importButton = true, placeholders = {}, display = {} }: Props) {
  const { name, data, setTable } = useCase();
  const rows: Row[] = useMemo(() => data?.tables[table] ?? [], [data, table]);
  const gridApi = useRef<GridApi<Row> | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const help = COLUMN_HELP[table] ?? {};
  const all = COLUMNS[table];
  const cols = columns ?? all;
  const blank = (): Row => ({ ...Object.fromEntries(all.map((c) => [c, null])), ...(fill ?? {}) });

  const columnDefs = useMemo<ColDef<Row>[]>(() => [
    ...cols.map((c): ColDef<Row> => c === FLAG ? {
      field: c,
      headerName: columnLabels[c] ?? c,
      editable: false,
      filter: false,
      cellStyle: { textAlign: "center" },
      cellRenderer: (p: { value: unknown; node: { setDataValue: (k: string, v: number) => void } }) => (
        <input type="checkbox" checked={p.value !== 0} aria-label={c}
               onChange={(e) => p.node.setDataValue(c, e.currentTarget.checked ? 1 : 0)} />
      ),
    } : ({
      field: c,
      headerName: columnLabels[c] ?? c,
      editable: true,
      type: NUMERIC.has(c) ? "numericColumn" : undefined,
      valueParser: (p) => parseCell(c, String(p.newValue ?? "")),
      valueFormatter: (p) => (p.value == null || p.value === "") && placeholders[c] ? placeholders[c]
        : NUMERIC.has(c) ? formatCell(c, p.value) : p.value == null ? "" : display[c]?.(p.value) ?? String(p.value),
      minWidth: placeholders[c] || display[c] ? 150 : undefined,
      flex: display[c] ? 1 : undefined,
      cellClassRules: { "cell-bad": (p) => NUMERIC.has(c) && p.value != null && p.value !== "" && typeof p.value !== "number",
                        "cell-default": (p) => (p.value == null || p.value === "") && Boolean(placeholders[c]) },
    })),
    ...extraColumns,
  ], [cols, columnLabels, extraColumns, placeholders, display]);

  // AG Grid edits the row objects in place; a row's position in `rows` is found by identity.
  const commit = useCallback(() => setTable(table, rows.map((r) => ({ ...r }))), [setTable, table, rows]);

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
    const order: number[] = [];                             // displayed position -> index in rows
    g.forEachNodeAfterFilterAndSort((n) => { if (n.data) order.push(rows.indexOf(n.data)); });
    const next = rows.map((r) => ({ ...r }));
    lines.forEach((line, k) => {
      let idx = order[focus.rowIndex + k];
      if (idx === undefined) { next.push(blank()); idx = next.length - 1; }
      line.split("\t").forEach((cell, j) => {
        const col = displayed[start + j];
        if (col) next[idx][col] = parseCell(col, cell);
      });
    });
    setTable(table, next);
  };

  const addRow = () => setTable(table, [...rows, blank()]);
  const deleteSelected = () => {
    const sel = new Set((gridApi.current?.getSelectedNodes() ?? []).map((n) => n.data));
    setTable(table, rows.filter((r) => !sel.has(r)));
    setConfirmDelete(false);
  };

  return (
    <div>
      <Group gap="xs" mb="xs">
        <Button size="xs" variant="light" onClick={addRow}>Add row</Button>
        <Button size="xs" variant="light" color="red" disabled={!selected} onClick={() => setConfirmDelete(true)}>
          Delete {selected ? `(${selected})` : ""}
        </Button>
        {importButton && <Button size="xs" variant="light" onClick={() => setImportOpen(true)}>Import file…</Button>}
        {importButton && <Button size="xs" variant="subtle" onClick={() => downloadTemplate(table, all)}>Template (CSV)</Button>}
        <Menu>
          <Menu.Target><Button size="xs" variant="default" disabled={!name}>Export</Button></Menu.Target>
          <Menu.Dropdown>
            <Menu.Item component="a" href={name ? api.exportUrl(name, table, "csv") : undefined}>CSV</Menu.Item>
            <Menu.Item component="a" href={name ? api.exportUrl(name, table, "xlsx") : undefined}>XLSX</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        {toolbar}
        <Text size="xs" c="dimmed">{rows.length} rows. Paste from a spreadsheet into the focused cell.</Text>
      </Group>
      {Object.keys(help).length > 0 && (
        <Group gap="sm" mb="xs">
          <Text size="xs" c="dimmed">Columns:</Text>
          {cols.filter((c) => help[c]).map((c) => (
            <Group key={c} gap={3} wrap="nowrap">
              <Text size="xs">{columnLabels[c] ?? c}</Text>
              <HelpButton title={columnLabels[c] ?? c} help={help[c]} />
            </Group>
          ))}
        </Group>
      )}
      <div style={{ height }} onPaste={onPaste} className="hscroll-top">
        <AgGridReact<Row>
          rowData={rows}
          columnDefs={columnDefs}
          defaultColDef={{ minWidth: 90, sortable: true, filter: true, resizable: true }}
          autoSizeStrategy={{ type: "fitCellContents" }}
          alwaysShowHorizontalScroll
          rowSelection={{ mode: "multiRow", enableClickSelection: false }}
          onGridReady={(e: GridReadyEvent<Row>) => { gridApi.current = e.api; }}
          onCellValueChanged={commit}
          onSelectionChanged={() => setSelected(gridApi.current?.getSelectedNodes().length ?? 0)}
          stopEditingWhenCellsLoseFocus
        />
      </div>
      <Modal opened={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete rows" size="sm">
        <Text size="sm">Delete {selected} selected row{selected === 1 ? "" : "s"}? The change is kept only after Save; reload the case to undo.</Text>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button color="red" onClick={deleteSelected}>Delete</Button>
        </Group>
      </Modal>
      {importButton && <ImportDialog table={table} opened={importOpen} onClose={() => setImportOpen(false)} />}
    </div>
  );
}
