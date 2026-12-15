import type { ColDef, GridApi } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { useMemo, useRef, type ClipboardEvent } from "react";
import { formatCell, parseCell } from "./DataTable";

export interface Cell { row: string; col: string; value: number | string | null }

interface Props {
  rowIds: string[];
  colIds: string[];
  rowHeader: string;
  get: (row: string, col: string) => number | string | null;
  onChange: (cells: Cell[]) => void;
  numeric?: boolean;
  height?: number;
}

type MRow = Record<string, string | number | null> & { __id: string };

/** Editable "rows x columns" matrix with paste from spreadsheets (one value per cell). */
export function MatrixGrid({ rowIds, colIds, rowHeader, get, onChange, numeric = true, height = 240 }: Props) {
  const api = useRef<GridApi<MRow> | null>(null);
  const kind = numeric ? "capex_eur" : "text";          // parseCell: numeric column name or free text
  const rows = useMemo<MRow[]>(() => rowIds.map((r) => ({ __id: r, ...Object.fromEntries(colIds.map((c) => [c, get(r, c)])) })),
                               [rowIds, colIds, get]);
  const cols = useMemo<ColDef<MRow>[]>(() => [
    { field: "__id", headerName: rowHeader, editable: false, pinned: "left", width: 110 },
    ...colIds.map((c): ColDef<MRow> => ({
      field: c, headerName: c, editable: true, flex: 1, minWidth: 110,
      type: numeric ? "numericColumn" : undefined,
      valueParser: (p) => parseCell(kind, String(p.newValue ?? "")),
      valueFormatter: numeric ? (p) => formatCell(kind, p.value) : undefined,
      cellClassRules: { "cell-empty": (p) => p.value == null || p.value === "",
                        "cell-bad": (p) => numeric && p.value != null && p.value !== "" && typeof p.value !== "number" },
    })),
  ], [colIds, rowHeader, numeric, kind]);

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const g = api.current;
    if (!g || g.getEditingCells().length) return;
    const focus = g.getFocusedCell();
    const text = e.clipboardData.getData("text/plain");
    if (!focus || !text) return;
    e.preventDefault();
    const start = colIds.indexOf(focus.column.getColId());
    if (start < 0) return;
    const out: Cell[] = [];
    text.replace(/\r/g, "").split("\n").filter((l, k, a) => l !== "" || k < a.length - 1).forEach((line, k) => {
      const row = rowIds[focus.rowIndex + k];
      if (!row) return;
      line.split("\t").forEach((v, j) => {
        const col = colIds[start + j];
        if (col) out.push({ row, col, value: parseCell(kind, v) });
      });
    });
    onChange(out);
  };

  return (
    <div style={{ height }} onPaste={onPaste}>
      <AgGridReact<MRow>
        rowData={rows}
        columnDefs={cols}
        getRowId={(p) => p.data.__id}
        onGridReady={(e) => { api.current = e.api; }}
        onCellValueChanged={(e) => {
          const col = e.colDef.field as string;
          onChange([{ row: e.data.__id, col, value: (e.newValue ?? null) as number | string | null }]);
        }}
        stopEditingWhenCellsLoseFocus
      />
    </div>
  );
}
