import { Button, Checkbox, Group, Text } from "@mantine/core";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MlMap, MapMouseEvent, Marker, StyleSpecification } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Lines, Row } from "../types";

maplibregl.setWorkerUrl(workerUrl);   // the worker is a separate file in MapLibre 6; let Vite ship it

export const DEFAULT_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_ATTRIBUTION = "© OpenStreetMap contributors";
const TILES_KEY = "rno.basemap";

export function basemap(): { url: string; attribution: string } {
  try {
    const v = JSON.parse(localStorage.getItem(TILES_KEY) ?? "null");
    if (v?.url) return v;
  } catch { /* default */ }
  return { url: DEFAULT_TILES, attribution: DEFAULT_ATTRIBUTION };
}

export function setBasemap(url: string, attribution: string) {
  localStorage.setItem(TILES_KEY, JSON.stringify({ url, attribution }));
}

function style(): StyleSpecification {
  const b = basemap();
  return {
    version: 8,
    sources: {
      base: { type: "raster", tiles: [b.url], tileSize: 256, attribution: b.attribution, maxzoom: 19 },
      lines: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      { id: "base", type: "raster", source: "base" },
      { id: "lines-solid", type: "line", source: "lines", filter: ["!", ["get", "dashed"]],
        paint: { "line-color": ["coalesce", ["get", "color"], "#495057"], "line-width": ["coalesce", ["get", "width"], 2],
                 "line-opacity": 0.85 } },
      { id: "lines-dashed", type: "line", source: "lines", filter: ["==", ["get", "dashed"], true],
        paint: { "line-color": ["coalesce", ["get", "color"], "#1c7ed6"], "line-width": ["coalesce", ["get", "width"], 2],
                 "line-dasharray": [2, 2] } },
    ],
  };
}

const PALETTE = ["#1971c2", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5c940d",
                 "#3b5bdb", "#a61e4d", "#087f5b", "#862e9c", "#d9480f", "#364fc7"];

export type Layer = "nodes" | "sites";
type Shown = Layer | "ports" | "lines";

interface Props {
  nodes: Row[];
  sites: Row[];
  ports?: Row[];
  lines?: Lines;                          // drawn under the points; properties: color, width, dashed, label
  editable?: Layer | null;                // the layer that can be dragged and added to
  onMove?: (layer: Layer, index: number, lat: number, lon: number) => void;
  onAdd?: (layer: Layer, lat: number, lon: number) => void;
  onPick?: (layer: Layer, index: number) => void;
  picked?: { layer: Layer; index: number } | null;
  height?: number | string;
  legend?: React.ReactNode;
  nodeStyle?: (r: Row, k: number) => { color?: string; title?: string };
  siteStyle?: (r: Row, k: number) => { size?: number; color?: string; faded?: boolean; label?: string; title?: string };
  exportName?: string;                    // shows a PNG export button
}

interface Spec { lng: number; lat: number; shape: "circle" | "square" | "text"; size: number; color: string; opacity: number;
                 border: string; label?: string }

export const num = (v: unknown) => (typeof v === "number" ? v : v === null || v === "" || v === undefined ? NaN : Number(v));
export const valid = (r: Row) => Number.isFinite(num(r.lat)) && Number.isFinite(num(r.lon));

/** Map with demand nodes (circles, area ~ demand, colour by region), sites (squares), ports and lines. */
export function MapView({ nodes, sites, ports, lines, editable = null, onMove, onAdd, onPick, picked = null,
                          height = 520, legend, nodeStyle, siteStyle, exportName }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const specs = useRef<Spec[]>([]);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [show, setShow] = useState<Record<Shown, boolean>>({ nodes: true, sites: true, ports: true, lines: true });
  const [adding, setAdding] = useState(false);
  const addRef = useRef({ adding, editable, onAdd });
  addRef.current = { adding, editable, onAdd };

  const regions = useMemo(() => [...new Set(nodes.map((n) => String(n.region ?? "")))].sort(), [nodes]);
  const maxW = useMemo(() => Math.max(1, ...nodes.map((n) => num(n.demand_t)).filter(Number.isFinite)), [nodes]);

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: style(), center: [10, 45], zoom: 3,
                                   canvasContextAttributes: { preserveDrawingBuffer: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    m.on("click", (e: MapMouseEvent) => {
      const a = addRef.current;
      if (a.adding && a.editable && a.onAdd) {
        a.onAdd(a.editable, +e.lngLat.lat.toFixed(6), +e.lngLat.lng.toFixed(6));
        setAdding(false);
      }
    });
    m.on("load", () => setReady(true));
    map.current = m;
    return () => { m.remove(); map.current = null; setReady(false); };
  }, []);

  useEffect(() => {
    const src = ready ? (map.current?.getSource("lines") as GeoJSONSource | undefined) : undefined;
    src?.setData((show.lines && lines ? lines : { type: "FeatureCollection", features: [] }) as FeatureCollection);
  }, [ready, lines, show.lines]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((x) => x.remove());
    markers.current = [];
    specs.current = [];
    const add = (layer: Shown, r: Row, k: number) => {
      const el = document.createElement("div");
      const isPicked = picked && picked.layer === layer && picked.index === k;
      if (layer === "nodes") {
        const d = 8 + 36 * Math.sqrt(Math.max(0, num(r.demand_t)) / maxW);   // area ~ demand
        const st = nodeStyle?.(r, k) ?? {};
        const color = st.color ?? PALETTE[regions.indexOf(String(r.region ?? "")) % PALETTE.length];
        Object.assign(el.style, { width: `${d}px`, height: `${d}px`, borderRadius: "50%", background: color,
                                  opacity: isPicked ? "1" : "0.75", border: isPicked ? "3px solid #000" : "1px solid white" });
        el.title = st.title ?? `${r.node_id ?? ""} ${r.name ?? ""}\n${r.region ? `${r.region}\n` : ""}${num(r.demand_t).toLocaleString("en")} t/year`;
        specs.current.push({ lng: num(r.lon), lat: num(r.lat), shape: "circle", size: d, color, opacity: 0.75, border: "#fff" });
      } else if (layer === "sites") {
        const off = r.active === 0;
        const st = siteStyle?.(r, k) ?? {};
        const size = st.size ?? 12;
        const color = st.color ?? (off ? "#adb5bd" : "#212529");
        const opacity = st.faded ? 0.35 : 1;
        Object.assign(el.style, { width: `${size}px`, height: `${size}px`, background: color, opacity: String(opacity),
                                  border: isPicked ? "3px solid #fa5252" : "2px solid white", boxShadow: "0 0 2px #000",
                                  position: "relative" });
        if (st.label) {
          const lab = document.createElement("span");
          lab.textContent = st.label;
          Object.assign(lab.style, { position: "absolute", left: `${size + 4}px`, top: "-2px", fontSize: "11px", fontWeight: "700",
                                     color: "#212529", textShadow: "0 0 3px white, 0 0 3px white", whiteSpace: "nowrap" });
          el.appendChild(lab);
        }
        const rent = r.rent_eur_m2_month == null || r.rent_eur_m2_month === "" ? "rent: general value" : `rent: ${r.rent_eur_m2_month} /m²/month`;
        el.title = st.title ?? `${r.site_id ?? ""} ${r.name ?? ""}\n${rent}${off ? "\ninactive" : ""}`;
        specs.current.push({ lng: num(r.lon), lat: num(r.lat), shape: "square", size, color, opacity, border: "#fff", label: st.label });
      } else {
        el.textContent = "⚓";
        Object.assign(el.style, { fontSize: "16px", color: "#1864ab", textShadow: "0 0 3px white" });
        el.title = `${r.port_id ?? ""} ${r.name ?? ""}`;
        specs.current.push({ lng: num(r.lon), lat: num(r.lat), shape: "text", size: 16, color: "#1864ab", opacity: 1, border: "", label: "⚓" });
      }
      const drag = layer === editable;
      el.style.cursor = drag ? "grab" : onPick && layer !== "ports" ? "pointer" : "default";
      if (onPick && (layer === "nodes" || layer === "sites")) {
        el.addEventListener("click", (ev) => { ev.stopPropagation(); onPick(layer, k); });
      }
      const mk = new maplibregl.Marker({ element: el, draggable: drag }).setLngLat([num(r.lon), num(r.lat)]).addTo(m);
      if (drag && onMove) {
        mk.on("dragend", () => { const p = mk.getLngLat(); onMove(layer as Layer, k, +p.lat.toFixed(6), +p.lng.toFixed(6)); });
      }
      markers.current.push(mk);
    };
    if (show.ports && ports) ports.forEach((r, k) => valid(r) && add("ports", r, k));
    if (show.nodes) nodes.forEach((r, k) => valid(r) && add("nodes", r, k));
    if (show.sites) sites.forEach((r, k) => valid(r) && add("sites", r, k));      // sites above nodes
    const pts = [...nodes, ...sites].filter(valid);
    if (!fitted.current && pts.length) {
      const b = new maplibregl.LngLatBounds();
      pts.forEach((r) => b.extend([num(r.lon), num(r.lat)]));
      m.fitBounds(b, { padding: 40, duration: 0, maxZoom: 10 });
      fitted.current = true;
    }
  }, [nodes, sites, ports, show, editable, onMove, onPick, picked, regions, maxW, nodeStyle, siteStyle]);

  const exportPng = () => {
    const m = map.current;
    if (!m) return;
    const src = m.getCanvas();
    const ratio = src.width / src.clientWidth;
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const g = out.getContext("2d")!;
    g.drawImage(src, 0, 0);
    g.scale(ratio, ratio);
    for (const s of specs.current) {            // HTML markers are not part of the WebGL canvas: draw them again
      const p = m.project([s.lng, s.lat]);
      g.globalAlpha = s.opacity;
      if (s.shape === "text") {
        g.font = `${s.size}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = s.color;
        g.fillText(s.label ?? "", p.x, p.y);
        continue;
      }
      g.fillStyle = s.color; g.strokeStyle = s.border; g.lineWidth = s.shape === "circle" ? 1 : 2;
      g.beginPath();
      if (s.shape === "circle") g.arc(p.x, p.y, s.size / 2, 0, 2 * Math.PI);
      else g.rect(p.x - s.size / 2, p.y - s.size / 2, s.size, s.size);
      g.fill(); g.stroke();
      if (s.label) {
        g.globalAlpha = 1; g.font = "bold 11px sans-serif"; g.textAlign = "left"; g.textBaseline = "middle";
        g.lineWidth = 3; g.strokeStyle = "#fff"; g.strokeText(s.label, p.x + s.size / 2 + 4, p.y);
        g.fillStyle = "#212529"; g.fillText(s.label, p.x + s.size / 2 + 4, p.y);
      }
    }
    g.globalAlpha = 1;
    const att = basemap().attribution;
    g.font = "10px sans-serif"; g.textAlign = "right"; g.textBaseline = "bottom";
    const w = g.measureText(att).width;
    g.fillStyle = "rgba(255,255,255,0.8)"; g.fillRect(src.clientWidth - w - 8, src.clientHeight - 16, w + 8, 16);
    g.fillStyle = "#333"; g.fillText(att, src.clientWidth - 4, src.clientHeight - 3);
    const a = document.createElement("a");
    a.href = out.toDataURL("image/png");
    a.download = `${exportName ?? "map"}.png`;
    a.click();
  };

  return (
    <div>
      <Group gap="md" mb={4}>
        <Checkbox size="xs" label="Demand nodes (circles)" checked={show.nodes}
                  onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, nodes: v })); }} />
        <Checkbox size="xs" label="Candidate sites (squares)" checked={show.sites}
                  onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, sites: v })); }} />
        {ports && <Checkbox size="xs" label="Ports (⚓)" checked={show.ports}
                            onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, ports: v })); }} />}
        {lines && <Checkbox size="xs" label="Lines" checked={show.lines}
                            onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, lines: v })); }} />}
        {exportName && <Button size="compact-xs" variant="subtle" onClick={exportPng}>PNG</Button>}
        {editable && onAdd && (
          <Checkbox size="xs" label={`Click on the map to add a ${editable === "nodes" ? "node" : "site"}`} checked={adding}
                    onChange={(e) => setAdding(e.currentTarget.checked)} />
        )}
      </Group>
      <div ref={box} style={{ height, borderRadius: 6, overflow: "hidden", cursor: adding ? "crosshair" : undefined }} />
      {legend}
      {!legend && regions.length > 1 && show.nodes && (
        <Group gap="xs" mt={4}>
          {regions.map((g, k) => (
            <Group key={g} gap={4}>
              <div style={{ width: 10, height: 10, borderRadius: "50%", background: PALETTE[k % PALETTE.length] }} />
              <Text size="xs">{g || "(no region)"}</Text>
            </Group>
          ))}
        </Group>
      )}
    </div>
  );
}

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
            Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}
