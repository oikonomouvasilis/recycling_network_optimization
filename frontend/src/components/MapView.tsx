import { Checkbox, Group, Text } from "@mantine/core";
import * as maplibregl from "maplibre-gl";
import type { Map as MlMap, MapMouseEvent, Marker, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Row } from "../types";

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
    sources: { base: { type: "raster", tiles: [b.url], tileSize: 256, attribution: b.attribution, maxzoom: 19 } },
    layers: [{ id: "base", type: "raster", source: "base" }],
  };
}

const PALETTE = ["#1971c2", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5c940d",
                 "#3b5bdb", "#a61e4d", "#087f5b", "#862e9c", "#d9480f", "#364fc7"];

export type Layer = "nodes" | "sites";

interface Props {
  nodes: Row[];
  sites: Row[];
  editable: Layer;                        // the layer that can be dragged and added to
  onMove: (layer: Layer, index: number, lat: number, lon: number) => void;
  onAdd: (layer: Layer, lat: number, lon: number) => void;
  height?: number | string;
}

const num = (v: unknown) => (typeof v === "number" ? v : v === null || v === "" ? NaN : Number(v));
const valid = (r: Row) => Number.isFinite(num(r.lat)) && Number.isFinite(num(r.lon));

/** Map with demand nodes (circles, area ~ demand, colour by region) and sites (squares). */
export function MapView({ nodes, sites, editable, onMove, onAdd, height = 520 }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const fitted = useRef(false);
  const [show, setShow] = useState<Record<Layer, boolean>>({ nodes: true, sites: true });
  const [adding, setAdding] = useState(false);
  const addRef = useRef({ adding, editable, onAdd });
  addRef.current = { adding, editable, onAdd };

  const regions = useMemo(() => [...new Set(nodes.map((n) => String(n.region ?? "")))].sort(), [nodes]);
  const maxW = useMemo(() => Math.max(1, ...nodes.map((n) => num(n.demand_t)).filter(Number.isFinite)), [nodes]);

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: style(), center: [10, 45], zoom: 3 });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    m.on("click", (e: MapMouseEvent) => {
      const a = addRef.current;
      if (a.adding) { a.onAdd(a.editable, +e.lngLat.lat.toFixed(6), +e.lngLat.lng.toFixed(6)); setAdding(false); }
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((x) => x.remove());
    markers.current = [];
    const add = (layer: Layer, r: Row, k: number) => {
      const el = document.createElement("div");
      if (layer === "nodes") {
        const d = 8 + 36 * Math.sqrt(Math.max(0, num(r.demand_t)) / maxW);   // area ~ demand
        const color = PALETTE[regions.indexOf(String(r.region ?? "")) % PALETTE.length];
        Object.assign(el.style, { width: `${d}px`, height: `${d}px`, borderRadius: "50%", background: color,
                                  opacity: "0.75", border: "1px solid white" });
        el.title = `${r.node_id ?? ""} ${r.name ?? ""}\n${r.region ? `${r.region}\n` : ""}${num(r.demand_t).toLocaleString("en")} t/year`;
      } else {
        const off = r.active === 0;
        Object.assign(el.style, { width: "12px", height: "12px", background: off ? "#adb5bd" : "#212529",
                                  border: "2px solid white", boxShadow: "0 0 2px #000" });
        const rent = r.rent_eur_m2_month === null || r.rent_eur_m2_month === "" ? "rent: general value" : `rent: ${r.rent_eur_m2_month} /m²/month`;
        el.title = `${r.site_id ?? ""} ${r.name ?? ""}\n${rent}${off ? "\ninactive" : ""}`;
      }
      el.style.cursor = layer === editable ? "grab" : "default";
      const mk = new maplibregl.Marker({ element: el, draggable: layer === editable })
        .setLngLat([num(r.lon), num(r.lat)]).addTo(m);
      mk.on("dragend", () => { const p = mk.getLngLat(); onMove(layer, k, +p.lat.toFixed(6), +p.lng.toFixed(6)); });
      markers.current.push(mk);
    };
    if (show.sites) sites.forEach((r, k) => valid(r) && add("sites", r, k));
    if (show.nodes) nodes.forEach((r, k) => valid(r) && add("nodes", r, k));
    const pts = [...nodes, ...sites].filter(valid);
    if (!fitted.current && pts.length) {
      const b = new maplibregl.LngLatBounds();
      pts.forEach((r) => b.extend([num(r.lon), num(r.lat)]));
      m.fitBounds(b, { padding: 40, duration: 0, maxZoom: 10 });
      fitted.current = true;
    }
  }, [nodes, sites, show, editable, onMove, regions, maxW]);

  return (
    <div>
      <Group gap="md" mb={4}>
        <Checkbox size="xs" label="Demand nodes (circles)" checked={show.nodes}
                  onChange={(e) => setShow((s) => ({ ...s, nodes: e.currentTarget.checked }))} />
        <Checkbox size="xs" label="Candidate sites (squares)" checked={show.sites}
                  onChange={(e) => setShow((s) => ({ ...s, sites: e.currentTarget.checked }))} />
        <Checkbox size="xs" label={`Click on the map to add a ${editable === "nodes" ? "node" : "site"}`} checked={adding}
                  onChange={(e) => setAdding(e.currentTarget.checked)} />
      </Group>
      <div ref={box} style={{ height, borderRadius: 6, overflow: "hidden", cursor: adding ? "crosshair" : undefined }} />
      {regions.length > 1 && show.nodes && (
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
