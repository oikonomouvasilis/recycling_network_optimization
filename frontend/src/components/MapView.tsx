import { Button, Checkbox, Group, Popover, ScrollArea, Stack, Text } from "@mantine/core";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MlMap, MapLayerMouseEvent, MapMouseEvent, StyleSpecification } from "maplibre-gl";
import type { Feature, FeatureCollection, Point } from "geojson";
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

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const POINT_LAYOUT = { "icon-allow-overlap": true, "icon-ignore-placement": true } as const;
/** Points of a layer closer than this to the first (largest) point of a group are shown as one icon. */
export const GROUP_KM = 20;
/** From this zoom on, a group shows its members (20 km is then about 80 pixels or more). */
const SPLIT_ZOOM = 8;
const SOURCES = ["nodes", "nodesM", "nodesG", "sites", "sitesM", "sitesG", "marked"] as const;
type Src = (typeof SOURCES)[number];

function style(): StyleSpecification {
  const b = basemap();
  const geo = { type: "geojson", data: EMPTY } as const;
  const point = (id: string, source: Src, extra: object = {}) => ({
    id, type: "symbol", source, ...extra,
    layout: { ...POINT_LAYOUT, "icon-image": ["get", "img"], "symbol-sort-key": ["get", "sort"] },
    paint: { "icon-opacity": ["get", "op"] },
  });
  return {
    version: 8,
    sources: {
      base: { type: "raster", tiles: [b.url], tileSize: 256, attribution: b.attribution, maxzoom: 19 },
      lines: geo,
      // single points (always), members of groups (zoomed in) and groups (zoomed out); labelled sites never grouped
      nodes: geo, nodesM: geo, nodesG: geo, sites: geo, sitesM: geo, sitesG: geo, marked: geo, ports: geo,
    },
    layers: [
      { id: "base", type: "raster", source: "base" },
      { id: "lines-solid", type: "line", source: "lines", filter: ["!=", ["get", "dashed"], true],
        paint: { "line-color": ["coalesce", ["get", "color"], "#495057"], "line-width": ["coalesce", ["get", "width"], 2],
                 "line-opacity": 0.85 } },
      { id: "lines-dashed", type: "line", source: "lines", filter: ["==", ["get", "dashed"], true],
        paint: { "line-color": ["coalesce", ["get", "color"], "#1c7ed6"], "line-width": ["coalesce", ["get", "width"], 2],
                 "line-dasharray": [2, 2] } },
      point("nodes-point", "nodes"), point("nodes-member", "nodesM", { minzoom: SPLIT_ZOOM }),
      point("sites-point", "sites"), point("sites-member", "sitesM", { minzoom: SPLIT_ZOOM }),
      point("nodes-group", "nodesG", { maxzoom: SPLIT_ZOOM }), point("sites-group", "sitesG", { maxzoom: SPLIT_ZOOM }),
      point("marked-point", "marked"),
      { id: "ports-point", type: "symbol", source: "ports", layout: { ...POINT_LAYOUT, "icon-image": "port" } },
    ],
  } as StyleSpecification;
}

/** Groups of points: the largest point not yet grouped takes every other free point within `km` of it. */
function groupPoints(pts: { lat: number; lon: number; weight: number }[], km: number): number[][] {
  const order = pts.map((_, k) => k).sort((a, b) => pts[b].weight - pts[a].weight);
  const used = new Set<number>();
  const groups: number[][] = [];
  for (const c of order) {
    if (used.has(c)) continue;
    const g = [c];
    used.add(c);
    for (const k of order) {
      if (!used.has(k) && haversineKm(pts[c].lat, pts[c].lon, pts[k].lat, pts[k].lon) <= km) { g.push(k); used.add(k); }
    }
    groups.push(g);
  }
  return groups;
}

const PALETTE = ["#1971c2", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#f08c00", "#5c940d",
                 "#3b5bdb", "#a61e4d", "#087f5b", "#862e9c", "#d9480f", "#364fc7"];
// groups have their own colour, not used for regions or sites
const GROUP_COLOR = { bin: "#6d4c41", factory: "#6d4c41" } as const;

// Icons on a 24 x 24 grid.
export const ICONS = {
  // wheelie bin: lid with handle, tapered body, two wheels
  bin: "M9 1.5h6v2h5.5v3h-17v-3H9z M4.6 7.5h14.8l-1.5 13H6.1z M6 21a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0z M15 21a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0z",
  // factory: saw-tooth roof and a chimney
  factory: "M1.5 22.5V10l6 4.2V10l6 4.2V10l5 3.5V2h4v20.5z",
} as const;
type Kind = keyof typeof ICONS;
const TEXT_Y = { bin: 14.5, factory: 18.3 } as const;     // where a number sits inside the icon (24 grid)
const PR = 2;                                            // pixel ratio of the generated images

/** Draws one map image from its id: p|kind|color|size|outline|lineWidth|label, c|kind|count, or port. */
function makeImage(id: string): ImageData | null {
  const parts = id.split("|");
  let kind: Kind, color: string, size: number, outline = "#fff", lw = 1.4, label = "", count = "";
  if (parts[0] === "p") {
    kind = parts[1] as Kind; color = parts[2]; size = Number(parts[3]); outline = parts[4]; lw = Number(parts[5]);
    label = decodeURIComponent(parts[6] ?? "");
  } else if (parts[0] === "c") {
    kind = parts[1] as Kind; color = GROUP_COLOR[kind]; count = parts[2];
    size = Math.round(Math.min(46, 26 + 5 * Math.log2(Math.max(2, Number(count)))));
  } else if (id === "port") {
    const c = document.createElement("canvas");
    c.width = c.height = 20 * PR;
    const g = c.getContext("2d")!;
    g.scale(PR, PR);
    g.font = "16px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = 3; g.strokeStyle = "#fff"; g.strokeText("⚓", 10, 10);
    g.fillStyle = "#1864ab"; g.fillText("⚓", 10, 10);
    return g.getImageData(0, 0, c.width, c.height);
  } else return null;
  if (!ICONS[kind]) return null;
  const pad = 3;
  const font = "bold 11px sans-serif";
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font = font;
  const tw = label ? probe.measureText(label).width + 6 : 0;
  // symmetric width: the icon stays centred on the point, the label goes to the right
  const w = Math.ceil(size + 2 * pad + 2 * tw);
  const h = Math.ceil(Math.max(size + 2 * pad, label ? 16 : 0));
  const c = document.createElement("canvas");
  c.width = w * PR; c.height = h * PR;
  const g = c.getContext("2d")!;
  g.scale(PR, PR);
  const x0 = (w - size) / 2, y0 = (h - size) / 2;
  g.save();
  g.translate(x0, y0);
  g.scale(size / 24, size / 24);
  const path = new Path2D(ICONS[kind]);
  g.lineJoin = "round"; g.strokeStyle = outline; g.lineWidth = 2 * lw;
  g.stroke(path);
  g.fillStyle = color; g.fill(path);
  g.restore();
  if (count) {
    g.font = `bold ${Math.round(size * 0.36)}px sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = "#fff"; g.fillText(count, w / 2, y0 + (TEXT_Y[kind] / 24) * size);
  }
  if (label) {
    g.font = font; g.textAlign = "left"; g.textBaseline = "middle";
    g.lineWidth = 3; g.strokeStyle = "#fff"; g.strokeText(label, x0 + size + 4, h / 2);
    g.fillStyle = "#212529"; g.fillText(label, x0 + size + 4, h / 2);
  }
  return g.getImageData(0, 0, c.width, c.height);
}

const imageId = (kind: Kind, color: string, size: number, picked: boolean, label = "") =>
  `p|${kind}|${color}|${Math.round(size)}|${picked ? (kind === "bin" ? "#000" : "#fa5252") : "#fff"}|${picked ? 3 : 1.4}|${encodeURIComponent(label)}`;

export type Layer = "nodes" | "sites";
type Shown = Layer | "ports" | "lines";

interface Props {
  nodes: Row[];
  sites: Row[];
  ports?: Row[];
  lines?: Lines;                          // drawn under the points; properties: color, width, dashed, label
  editable?: Layer | null;                // the layer whose points can be dragged
  onMove?: (layer: Layer, index: number, lat: number, lon: number) => void;
  onPick?: (layer: Layer, index: number) => void;
  picked?: { layer: Layer; index: number } | null;
  height?: number | string;
  legend?: React.ReactNode;
  nodeStyle?: (r: Row, k: number) => { color?: string; title?: string };
  siteStyle?: (r: Row, k: number) => { size?: number; color?: string; faded?: boolean; label?: string; title?: string };
  exportName?: string;                    // shows a PNG export button
  tools?: React.ReactNode;                // extra controls in the row above the map
}

export const num = (v: unknown) => (typeof v === "number" ? v : v === null || v === "" || v === undefined ? NaN : Number(v));
export const valid = (r: Row) => Number.isFinite(num(r.lat)) && Number.isFinite(num(r.lon));

const coords = (r: Row) => `${num(r.lat).toFixed(5)}, ${num(r.lon).toFixed(5)}`;
/** Map label of a demand node: name, coordinates, annual quantity. */
export const nodeLabel = (r: Row) =>
  `${r.name ?? ""} (${r.node_id ?? ""})\n${coords(r)}\n${num(r.demand_t).toLocaleString("en", { maximumFractionDigits: 0 })} t/year`;
/** Map label of a candidate site: name and coordinates. */
export const siteLabel = (r: Row) => `${r.name ?? ""} (${r.site_id ?? ""})\n${coords(r)}${r.active === 0 ? "\ninactive" : ""}`;

type PointFeature = Feature<Point, { layer: Layer; idx: number; img: string; op: number; title: string; sort?: number; w?: number; fz?: number; src?: Src }>;

/** Map with demand nodes (bins, area ~ demand, colour by region), sites (factories), ports and lines.
 *  Points are drawn by the map itself at their coordinates. Points of a layer within GROUP_KM of each other are
 *  shown as one icon with their number (own colour) until the map is zoomed in. */
export function MapView({ nodes, sites, ports, lines, editable = null, onMove, onPick, picked = null,
                          height = 520, legend, nodeStyle, siteStyle, exportName, tools }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [show, setShow] = useState<Record<Shown, boolean>>({ nodes: true, sites: true, ports: true, lines: true });
  // single points hidden by the user (display only): "n<index>" for nodes, "s<index>" for sites
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const toggle = (keys: string[], visible: boolean) => setHidden((h) => {
    const next = new Set(h);
    keys.forEach((k) => (visible ? next.delete(k) : next.add(k)));
    return next;
  });
  const data = useRef<Record<Src, FeatureCollection>>(Object.fromEntries(SOURCES.map((s) => [s, EMPTY])) as Record<Src, FeatureCollection>);
  const handlers = useRef({ editable, onMove, onPick });
  handlers.current = { editable, onMove, onPick };

  const regions = useMemo(() => [...new Set(nodes.map((n) => String(n.region ?? "")))].sort(), [nodes]);
  const maxW = useMemo(() => Math.max(1, ...nodes.map((n) => num(n.demand_t)).filter(Number.isFinite)), [nodes]);

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: style(), center: [10, 45], zoom: 3,
                                   canvasContextAttributes: { preserveDrawingBuffer: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    m.on("styleimagemissing", (e) => {
      const img = makeImage(e.id);
      if (img && !m.hasImage(e.id)) m.addImage(e.id, img, { pixelRatio: PR });
    });
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, maxWidth: "320px" });
    const pointLayers = ["nodes-point", "nodes-member", "sites-point", "sites-member", "marked-point"];
    const groupLayers = ["nodes-group", "sites-group"];

    // routes: start, end and road distance on hover (registered first, so a point under the mouse wins)
    let onPoint = false;
    for (const id of ["lines-solid", "lines-dashed"]) {
      m.on("mousemove", id, (e: MapLayerMouseEvent) => {
        const label = e.features?.[0]?.properties?.label;
        if (onPoint || !label) return;
        m.getCanvas().style.cursor = "default";
        popup.setLngLat(e.lngLat).setText(String(label)).addTo(m);
      });
      m.on("mouseleave", id, () => { if (!onPoint) { m.getCanvas().style.cursor = ""; popup.remove(); } });
    }
    for (const id of [...pointLayers, ...groupLayers]) {
      m.on("mouseenter", id, () => { onPoint = true; });
      m.on("mousemove", id, (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as Record<string, unknown>;
        const group = groupLayers.includes(id);
        m.getCanvas().style.cursor = group || handlers.current.onPick ? "pointer"
          : handlers.current.editable === p.layer ? "grab" : "";
        popup.setLngLat((f.geometry as Point).coordinates as [number, number]).setText(String(p.title ?? "")).addTo(m);
      });
      m.on("mouseleave", id, () => { onPoint = false; m.getCanvas().style.cursor = ""; popup.remove(); });
    }
    for (const id of groupLayers) {
      m.on("click", id, (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        popup.remove();
        const [w, s, ea, n] = JSON.parse(String(f.properties?.bbox)) as number[];
        const cam = m.cameraForBounds([[w, s], [ea, n]], { padding: 80 });
        m.easeTo({ center: cam?.center ?? (f.geometry as Point).coordinates as [number, number],
                   zoom: Math.max(SPLIT_ZOOM + 0.3, Math.min(cam?.zoom ?? SPLIT_ZOOM + 1, 12)) });
      });
    }
    for (const id of pointLayers) {
      m.on("click", id, (e: MapLayerMouseEvent) => {
        const p = e.features?.[0]?.properties;
        if (p && handlers.current.onPick) handlers.current.onPick(p.layer as Layer, Number(p.idx));
      });
      // dragging a point of the editable layer corrects its coordinates
      m.on("mousedown", id, (e: MapLayerMouseEvent) => {
        const p = e.features?.[0]?.properties;
        const h = handlers.current;
        if (!p || !h.editable || p.layer !== h.editable || !h.onMove) return;
        e.preventDefault();
        const layer = p.layer as Layer, idx = Number(p.idx), src = p.src as Src;
        const fc = data.current[src];
        const feat = fc.features.find((f) => f.properties?.idx === idx) as PointFeature | undefined;
        if (!feat) return;
        popup.remove();
        m.getCanvas().style.cursor = "grabbing";
        const move = (ev: MapMouseEvent) => {
          feat.geometry.coordinates = [ev.lngLat.lng, ev.lngLat.lat];
          (m.getSource(src) as GeoJSONSource).setData(fc);
        };
        const up = (ev: MapMouseEvent) => {
          m.off("mousemove", move);
          m.getCanvas().style.cursor = "";
          handlers.current.onMove?.(layer, idx, +ev.lngLat.lat.toFixed(6), +ev.lngLat.lng.toFixed(6));
        };
        m.on("mousemove", move);
        m.once("mouseup", up);
      });
    }
    m.on("load", () => setReady(true));
    map.current = m;
    return () => { popup.remove(); m.remove(); map.current = null; setReady(false); };
  }, []);

  useEffect(() => {
    const src = ready ? (map.current?.getSource("lines") as GeoJSONSource | undefined) : undefined;
    src?.setData((show.lines && lines ? lines : EMPTY) as FeatureCollection);
  }, [ready, lines, show.lines]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const isPicked = (layer: Layer, k: number) => Boolean(picked && picked.layer === layer && picked.index === k);
    const pt = (r: Row): Point => ({ type: "Point", coordinates: [num(r.lon), num(r.lat)] });

    const nodeFeatures: PointFeature[] = [];
    nodes.forEach((r, k) => {
      if (!valid(r) || hidden.has(`n${k}`)) return;
      const d = 12 + 34 * Math.sqrt(Math.max(0, num(r.demand_t)) / maxW);   // area ~ demand
      const st = nodeStyle?.(r, k) ?? {};
      const color = st.color ?? PALETTE[regions.indexOf(String(r.region ?? "")) % PALETTE.length];
      nodeFeatures.push({ type: "Feature", geometry: pt(r), properties: {
        layer: "nodes", idx: k, img: imageId("bin", color, d, isPicked("nodes", k)), op: isPicked("nodes", k) ? 1 : 0.9,
        sort: -d, w: Math.max(0, num(r.demand_t)) || 0,
        title: st.title ?? nodeLabel(r),
      } });
    });
    const siteFeatures: PointFeature[] = [];
    const marked: PointFeature[] = [];
    sites.forEach((r, k) => {
      if (!valid(r) || r.active === 0 || hidden.has(`s${k}`)) return;   // inactive sites are left out of the model
      const st = siteStyle?.(r, k) ?? {};
      const size = st.size ?? 18;
      const color = st.color ?? "#212529";
      const f: PointFeature = { type: "Feature", geometry: pt(r), properties: {
        layer: "sites", idx: k, img: imageId("factory", color, size, isPicked("sites", k), st.label ?? ""),
        op: st.faded ? 0.4 : 1, fz: st.faded ? 1 : 0, title: st.title ?? siteLabel(r),
      } };
      (st.label ? marked : siteFeatures).push(f);
    });
    // groups of nearby points: the group icon (zoomed out) and its members (zoomed in)
    const split = (fs: PointFeature[], kind: Kind, base: "nodes" | "sites", on: boolean) => {
      const singles: PointFeature[] = [], members: PointFeature[] = [], groups: Feature[] = [];
      const gs = groupPoints(fs.map((f) => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
                                               weight: f.properties.w ?? 0 })), GROUP_KM);
      for (const g of gs) {
        if (g.length === 1) { singles.push({ ...fs[g[0]], properties: { ...fs[g[0]].properties, src: base } }); continue; }
        const xs = g.map((k) => fs[k].geometry.coordinates[0]), ys = g.map((k) => fs[k].geometry.coordinates[1]);
        const w = g.reduce((a, k) => a + (fs[k].properties.w ?? 0), 0);
        const faded = g.every((k) => fs[k].properties.fz);
        for (const k of g) members.push({ ...fs[k], properties: { ...fs[k].properties, src: `${base}M` as Src } });
        groups.push({ type: "Feature", geometry: { type: "Point", coordinates: [xs.reduce((a, b) => a + b) / g.length, ys.reduce((a, b) => a + b) / g.length] },
          properties: { img: `c|${kind}|${g.length}`, op: faded ? 0.4 : 1, sort: -g.length,
                        bbox: JSON.stringify([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]),
                        title: base === "nodes"
                          ? `${g.length} demand nodes within ${GROUP_KM} km, ${w.toLocaleString("en", { maximumFractionDigits: 0 })} t/year — click or zoom in`
                          : `${g.length} candidate sites within ${GROUP_KM} km — click or zoom in` } });
      }
      const fc = (x: Feature[]): FeatureCollection => ({ type: "FeatureCollection", features: on ? x : [] });
      return { [base]: fc(singles), [`${base}M`]: fc(members), [`${base}G`]: fc(groups) };
    };
    data.current = {
      ...split(nodeFeatures, "bin", "nodes", show.nodes),
      ...split(siteFeatures, "factory", "sites", show.sites),
      marked: { type: "FeatureCollection", features: show.sites ? marked.map((f) => ({ ...f, properties: { ...f.properties, src: "marked" } })) : [] },
    } as unknown as Record<Src, FeatureCollection>;
    // all images are made before the data reaches the map: an image made only when the map first misses it
    // can come too late for that tile, and the point is then not drawn
    const ids = new Set<string>([...nodeFeatures, ...siteFeatures, ...marked].map((f) => f.properties.img));
    for (let k = 2; k <= nodes.length; k++) ids.add(`c|bin|${k}`);
    for (let k = 2; k <= sites.length; k++) ids.add(`c|factory|${k}`);
    ids.add("port");
    for (const id of ids) {
      if (m.hasImage(id)) continue;
      const img = makeImage(id);
      if (img) m.addImage(id, img, { pixelRatio: PR });
    }
    for (const s of SOURCES) (m.getSource(s) as GeoJSONSource).setData(data.current[s]);
    const portFeatures = show.ports && ports ? ports.filter(valid).map((r): Feature => ({ type: "Feature", geometry: pt(r),
      properties: { title: `${r.port_id ?? ""} ${r.name ?? ""}` } })) : [];
    (m.getSource("ports") as GeoJSONSource).setData({ type: "FeatureCollection", features: portFeatures });

    const pts = [...nodes, ...sites].filter(valid);
    if (!fitted.current && pts.length) {
      const b = new maplibregl.LngLatBounds();
      pts.forEach((r) => b.extend([num(r.lon), num(r.lat)]));
      m.fitBounds(b, { padding: 40, duration: 0, maxZoom: 10 });
      fitted.current = true;
    }
  }, [ready, nodes, sites, ports, show, hidden, picked, regions, maxW, nodeStyle, siteStyle]);

  const exportPng = () => {
    const m = map.current;
    if (!m) return;
    const src = m.getCanvas();
    const ratio = src.width / src.clientWidth;
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const g = out.getContext("2d")!;
    g.drawImage(src, 0, 0);                    // points, groups and lines are part of the map canvas
    g.scale(ratio, ratio);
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
        <Checkbox size="xs" label="Demand nodes (bins)" checked={show.nodes}
                  onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, nodes: v })); }} />
        <Checkbox size="xs" label="Candidate sites (factories)" checked={show.sites}
                  onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, sites: v })); }} />
        {ports && <Checkbox size="xs" label="Ports (⚓)" checked={show.ports}
                            onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, ports: v })); }} />}
        {lines && <Checkbox size="xs" label="Routes" checked={show.lines}
                            onChange={(e) => { const v = e.currentTarget.checked; setShow((s) => ({ ...s, lines: v })); }} />}
        <Popover position="bottom-start" shadow="md" withinPortal>
          <Popover.Target>
            <Button size="compact-xs" variant="light">Choose points{hidden.size ? ` (${hidden.size} hidden)` : ""}</Button>
          </Popover.Target>
          <Popover.Dropdown p="xs">
            <Group gap="xs" mb={4}>
              <Button size="compact-xs" variant="subtle" onClick={() => setHidden(new Set())}>Show all</Button>
              <Text size="xs" c="dimmed">Display only: the model is not changed.</Text>
            </Group>
            <Group align="flex-start" gap="lg" wrap="nowrap">
              <ScrollArea.Autosize mah={360} w={260}>
                <Text size="xs" fw={600}>Demand nodes</Text>
                {regions.map((g, ri) => {
                  const ks = nodes.map((r, k) => (String(r.region ?? "") === g ? k : -1)).filter((k) => k >= 0);
                  const shown = ks.filter((k) => !hidden.has(`n${k}`)).length;
                  return (
                    <Stack key={g} gap={2} mt={4}>
                      <Checkbox size="xs" label={<b>{g || "(no region)"}</b>} color={PALETTE[ri % PALETTE.length]}
                                checked={shown === ks.length} indeterminate={shown > 0 && shown < ks.length}
                                onChange={(e) => toggle(ks.map((k) => `n${k}`), e.currentTarget.checked)} />
                      {ks.map((k) => (
                        <Checkbox key={k} size="xs" ml="md" label={`${nodes[k].name ?? ""} (${nodes[k].node_id ?? ""})`}
                                  checked={!hidden.has(`n${k}`)} onChange={(e) => toggle([`n${k}`], e.currentTarget.checked)} />
                      ))}
                    </Stack>
                  );
                })}
              </ScrollArea.Autosize>
              <ScrollArea.Autosize mah={360} w={220}>
                {(() => {
                  const ks = sites.map((r, k) => (r.active === 0 ? -1 : k)).filter((k) => k >= 0);
                  const shown = ks.filter((k) => !hidden.has(`s${k}`)).length;
                  return (
                    <Stack gap={2}>
                      <Checkbox size="xs" label={<b>Candidate sites</b>} color="dark"
                                checked={shown === ks.length} indeterminate={shown > 0 && shown < ks.length}
                                onChange={(e) => toggle(ks.map((k) => `s${k}`), e.currentTarget.checked)} />
                      {ks.map((k) => (
                        <Checkbox key={k} size="xs" ml="md" label={`${sites[k].name ?? ""} (${sites[k].site_id ?? ""})`}
                                  checked={!hidden.has(`s${k}`)} onChange={(e) => toggle([`s${k}`], e.currentTarget.checked)} />
                      ))}
                    </Stack>
                  );
                })()}
              </ScrollArea.Autosize>
            </Group>
          </Popover.Dropdown>
        </Popover>
        {tools}
        {exportName && <Button size="compact-xs" variant="subtle" onClick={exportPng}>PNG</Button>}
      </Group>
      <div ref={box} style={{ height, borderRadius: 6, overflow: "hidden" }} />
      <Text size="xs" c="dimmed" mt={2}>A brown icon with a number groups points within {GROUP_KM} km of each other; click it or zoom in to separate them.</Text>
      {legend}
      {!legend && regions.length > 1 && show.nodes && (
        <Group gap="xs" mt={4}>
          {regions.map((g, ri) => {
            // a region of the legend is a switch for all its nodes
            const ks = nodes.map((r, k) => (String(r.region ?? "") === g ? k : -1)).filter((k) => k >= 0);
            const shown = ks.filter((k) => !hidden.has(`n${k}`)).length;
            return (
              <Checkbox key={g} size="xs" color={PALETTE[ri % PALETTE.length]}
                        checked={shown === ks.length} indeterminate={shown > 0 && shown < ks.length}
                        onChange={(e) => toggle(ks.map((k) => `n${k}`), e.currentTarget.checked)}
                        label={<Group gap={4} wrap="nowrap">
                          <svg viewBox="0 0 24 24" width={12} height={12}><path d={ICONS.bin} fill={PALETTE[ri % PALETTE.length]} /></svg>
                          <span>{g || "(no region)"}</span>
                        </Group>} />
            );
          })}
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
