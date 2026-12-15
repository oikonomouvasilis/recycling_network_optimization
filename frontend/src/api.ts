// Calls to the local server (src/recycling_network_optimization/api/app.py), one function per endpoint.
// A failed call throws an Error with the server's message (its "detail"), which the pages show to the user.
import type { CaseData, FilePreview, Row, RunBody, RunMeta, RunPlan, SizePreview, Solution, SummaryRow, TableName,
              Validation, OsrmJob } from "./types";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const body = await r.json();
      if (body?.detail) msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return (await r.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  examples: () => call<string[]>("/api/examples"),
  osrmStart: (name: string, server: string | null, pause: number) =>
    call<OsrmJob>(`/api/cases/${encodeURIComponent(name)}/routes/osrm`, json("POST", { server, pause })),
  osrmStatus: (name: string) => call<OsrmJob>(`/api/cases/${encodeURIComponent(name)}/routes/osrm`),
  osrmCancel: (name: string) => call<OsrmJob>(`/api/cases/${encodeURIComponent(name)}/routes/osrm`, { method: "DELETE" }),
  exampleCopy: (example: string) => call<{ name: string | null }>(`/api/examples/${encodeURIComponent(example)}/copy`),
  cases: () => call<{ name: string; modified: string }[]>("/api/cases"),
  createCase: (name: string, example?: string) =>
    call<CaseData>("/api/cases", json("POST", { name, example: example ?? null })),
  getCase: (name: string) => call<CaseData>(`/api/cases/${encodeURIComponent(name)}`),
  saveConfig: (name: string, cfg: Record<string, unknown>) =>
    call<Record<string, unknown>>(`/api/cases/${encodeURIComponent(name)}/config`, json("PUT", cfg)),
  saveTable: (name: string, table: TableName, rows: Row[] | null, columns?: string[]) =>
    call<{ rows: Row[] | null }>(`/api/cases/${encodeURIComponent(name)}/tables/${table}`, json("PUT", { rows, columns })),
  validate: (name: string) => call<Validation>(`/api/cases/${encodeURIComponent(name)}/validate`),
  previewFile: (file: File, sheet?: string) => {
    const f = new FormData();
    f.append("file", file);
    if (sheet) f.append("sheet", sheet);
    return call<FilePreview>("/api/files/preview", { method: "POST", body: f });
  },
  importTable: (name: string, table: TableName, file: File, mapping: Record<string, string>, sheet?: string,
                asScenarioFile = false) => {
    const f = new FormData();
    f.append("file", file);
    f.append("mapping", JSON.stringify(mapping));
    if (sheet) f.append("sheet", sheet);
    const path = asScenarioFile ? "scenario-files" : "import";
    return call<{ rows?: Row[]; file?: string }>(`/api/cases/${encodeURIComponent(name)}/${path}/${table}`,
      { method: "POST", body: f });
  },
  previewSizes: (name: string, body: { config?: Record<string, unknown>; sizes?: Row[]; capex?: Row[];
                                      price_index?: Row[] | null }) =>
    call<SizePreview>(`/api/cases/${encodeURIComponent(name)}/preview/sizes`, json("POST", body)),
  putRoutes: (name: string, file: File | null) => {
    const f = new FormData();
    if (file) f.append("file", file);
    return call<{ routes: { features: number } | null }>(`/api/cases/${encodeURIComponent(name)}/routes`,
      { method: "PUT", body: f });
  },
  importRoadMatrix: (name: string, distance: File, toll: File, priceYear: number) => {
    const f = new FormData();
    f.append("distance", distance);
    f.append("toll", toll);
    f.append("price_year", String(priceYear));
    return call<{ rows: Row[] }>(`/api/cases/${encodeURIComponent(name)}/import-matrix/road`, { method: "POST", body: f });
  },
  importSeaMatrix: (name: string, file: File) => {
    const f = new FormData();
    f.append("file", file);
    return call<{ rows: Row[] }>(`/api/cases/${encodeURIComponent(name)}/import-matrix/sea_paths`,
      { method: "POST", body: f });
  },
  planRun: (body: RunBody) => call<RunPlan>("/api/runs/plan", json("POST", body)),
  startRun: (body: RunBody & { time_limit?: number; second_best?: boolean }) => call<RunMeta>("/api/runs", json("POST", body)),
  runs: () => call<RunMeta[]>("/api/runs"),
  run: (id: string) => call<RunMeta & { rows: SummaryRow[] | null }>(`/api/runs/${id}`),
  cancelRun: (id: string) => call<RunMeta>(`/api/runs/${id}/cancel`, { method: "POST" }),
  eventsUrl: (id: string) => `/api/runs/${id}/events`,
  solution: (id: string, folder: string) => call<Solution>(`/api/runs/${id}/solutions/${encodeURIComponent(folder)}`),
  workbookUrl: (id: string, folder: string) => `/api/runs/${id}/workbook/${encodeURIComponent(folder)}`,
  runFileUrl: (id: string, folder: string, file: string) => `/api/runs/${id}/files/${encodeURIComponent(folder)}/${file}`,
  summaryUrl: (id: string, ext: "csv" | "xlsx") => `/api/runs/${id}/summary.${ext}`,
  exportUrl: (name: string, table: TableName, ext: "csv" | "xlsx") =>
    `/api/cases/${encodeURIComponent(name)}/tables/${table}/export.${ext}`,
};
