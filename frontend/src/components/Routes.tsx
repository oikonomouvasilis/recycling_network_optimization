import { Button, Checkbox, Group, Popover, ScrollArea, Stack, Text } from "@mantine/core";
import { useMemo } from "react";
import { haversineKm, num, valid } from "./MapView";
import { useCase } from "../state";
import type { LineFeature, Lines, Row } from "../types";

const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en", { maximumFractionDigits: d }) : "—");

/** green (short) -> red (long) */
function ramp(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const h = 120 * (1 - x);
  return `hsl(${h}, 75%, 42%)`;
}

/** Button with the lists of nodes (by region) and sites whose routes are drawn; same form as "Choose points". */
export function RouteChooser({ nodes, sites, regions, selNodes, selSites, setSelNodes, setSelSites }: {
  nodes: Row[]; sites: Row[]; regions: string[]; selNodes: string[]; selSites: string[];
  setSelNodes: (v: string[]) => void; setSelSites: (v: string[]) => void;
}) {
  const sn = new Set(selNodes), sst = new Set(selSites);
  const set = (cur: Set<string>, ids: string[], on: boolean) => {
    const next = new Set(cur);
    ids.forEach((k) => (on ? next.add(k) : next.delete(k)));
    return [...next];
  };
  const activeSites = sites.filter((r) => r.active !== 0).map((r) => String(r.site_id));
  const count = selNodes.length + selSites.length;
  return (
    <Popover position="bottom-start" shadow="md" withinPortal>
      <Popover.Target>
        <Button size="compact-xs" variant={count ? "filled" : "light"}>
          Choose routes{count ? ` (${selNodes.length} nodes, ${selSites.length} sites)` : ""}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Group gap="xs" mb={4}>
          <Button size="compact-xs" variant="subtle" color="gray" onClick={() => { setSelNodes([]); setSelSites([]); }}>Clear</Button>
          <Text size="xs" c="dimmed">Only nodes ticked = to all sites; only sites ticked = from all nodes.</Text>
        </Group>
        <Group align="flex-start" gap="lg" wrap="nowrap">
          <ScrollArea.Autosize mah={360} w={260}>
            <Checkbox size="xs" label={<b>Demand nodes</b>} checked={selNodes.length === nodes.length && nodes.length > 0}
                      indeterminate={selNodes.length > 0 && selNodes.length < nodes.length}
                      onChange={(e) => setSelNodes(e.currentTarget.checked ? nodes.map((r) => String(r.node_id)) : [])} />
            {regions.map((g) => {
              const ks = nodes.filter((r) => String(r.region ?? "") === g).map((r) => String(r.node_id));
              const on = ks.filter((k) => sn.has(k)).length;
              return (
                <Stack key={g} gap={2} mt={4}>
                  <Checkbox size="xs" ml="xs" label={<b>{g || "(no region)"}</b>} checked={on === ks.length} indeterminate={on > 0 && on < ks.length}
                            onChange={(e) => setSelNodes(set(sn, ks, e.currentTarget.checked))} />
                  {nodes.filter((r) => String(r.region ?? "") === g).map((r) => (
                    <Checkbox key={String(r.node_id)} size="xs" ml="lg" label={`${r.name ?? ""} (${r.node_id})`} checked={sn.has(String(r.node_id))}
                              onChange={(e) => setSelNodes(set(sn, [String(r.node_id)], e.currentTarget.checked))} />
                  ))}
                </Stack>
              );
            })}
          </ScrollArea.Autosize>
          <ScrollArea.Autosize mah={360} w={220}>
            <Stack gap={2}>
              <Checkbox size="xs" label={<b>Candidate sites</b>} checked={selSites.length === activeSites.length && activeSites.length > 0}
                        indeterminate={selSites.length > 0 && selSites.length < activeSites.length}
                        onChange={(e) => setSelSites(e.currentTarget.checked ? activeSites : [])} />
              {sites.filter((r) => r.active !== 0).map((r) => (
                <Checkbox key={String(r.site_id)} size="xs" ml="md" label={`${r.name ?? ""} (${r.site_id})`} checked={sst.has(String(r.site_id))}
                          onChange={(e) => setSelSites(set(sst, [String(r.site_id)], e.currentTarget.checked))} />
              ))}
            </Stack>
          </ScrollArea.Autosize>
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Legs of one pair in travel order as [from port, to port]: from the node always the leg with the nearest port next;
 *  consecutive legs that do not share a port are joined by road. null if a leg or a port coordinate is missing. */
function legOrder(legs: (string[] | undefined)[], start: [number, number], portAt: Map<string, Row>): [string, string][] | null {
  if (!legs.length || legs.some((l) => !l || l.some((p) => !portAt.has(p)))) return null;
  const d = (h: [number, number], id: string) => haversineKm(h[0], h[1], num(portAt.get(id)!.lat), num(portAt.get(id)!.lon));
  const out: [string, string][] = [];
  const rest = [...(legs as string[][])];
  let here = start;
  while (rest.length) {
    let i = 0;
    rest.forEach((l, k) => { if (Math.min(d(here, l[0]), d(here, l[1])) < Math.min(d(here, rest[i][0]), d(here, rest[i][1]))) i = k; });
    const [a, b] = rest.splice(i, 1)[0];
    const leg: [string, string] = d(here, a) <= d(here, b) ? [a, b] : [b, a];
    out.push(leg);
    here = [num(portAt.get(leg[1])!.lat), num(portAt.get(leg[1])!.lon)];
  }
  return out;
}

/** One pair to draw: its colour and extra lines for the hover label (e.g. the cost of the assignment). */
export interface PairToDraw { node_id: string; site_id: string; color?: string; extra?: string; width?: number }

type CaseLike = { tables: Partial<Record<string, Row[] | null>>; routes?: unknown } | null | undefined;

/** Lines of the given pairs: road along routes.geojson where it exists (else straight), legs by ship dashed blue
 *  between their ports, road between legs that do not share a port; hover label with start, end and road distance.
 *  Without a colour, road is green (short) to red (long). Also returns the ports the pairs use. */
export function pairLines(data: CaseLike, pairs: PairToDraw[]): { lines: Lines; usedPorts: Row[] } {
  const routeOf = new Map<string, LineFeature>();
  for (const f of (data?.routes as Lines | null | undefined)?.features ?? []) {
    // a pair with a ship has road parts: "node" (node to first port), "via1"... (between legs), "site" (last port to site)
    if (f.geometry?.type === "LineString")
      routeOf.set(`${f.properties?.node_id}\u0000${f.properties?.site_id}\u0000${f.properties?.part ?? ""}`, f);
  }
  const ports = data?.tables.ports ?? [];
  const portAt = new Map(ports.filter(valid).map((r) => [String(r.port_id), r]));
  const legsOf = new Map<string, string[]>();
  for (const r of data?.tables.sea_paths ?? []) {
    const k = `${r.node_id}\u0000${r.site_id}`;
    legsOf.set(k, [...(legsOf.get(k) ?? []), String(r.leg_id)]);
  }
  const legPorts = new Map((data?.tables.sea_legs ?? []).map((r) => [String(r.leg_id), [String(r.port_a), String(r.port_b)]]));
  const nodeAt = new Map((data?.tables.nodes ?? []).map((r) => [String(r.node_id), r]));
  const siteAt = new Map((data?.tables.sites ?? []).map((r) => [String(r.site_id), r]));
  const dist = new Map((data?.tables.road ?? []).map((r) => [`${r.node_id}\u0000${r.site_id}`, num(r.distance_km)]));

  const mine = pairs.map((q) => ({ q, n: nodeAt.get(q.node_id), s: siteAt.get(q.site_id), key: `${q.node_id}\u0000${q.site_id}` }))
    .filter((x) => x.n && x.s && valid(x.n) && valid(x.s));
  const ds = mine.map((x) => dist.get(x.key) ?? NaN).filter(Number.isFinite);
  const lo = Math.min(...ds), hi = Math.max(...ds);
  const xy = (r: Row): [number, number] => [num(r.lon), num(r.lat)];
  const features: LineFeature[] = [];
  const used = new Set<string>();
  for (const { q, n, s, key } of mine) {
    const d = dist.get(key) ?? NaN;
    const ship = legsOf.has(key);
    const color = q.color ?? ramp(hi > lo && Number.isFinite(d) ? (d - lo) / (hi - lo) : 0);
    const width = q.width ?? 2.5;
    const order = legOrder((legsOf.get(key) ?? []).map((id) => legPorts.get(id)), [num(n!.lat), num(n!.lon)], portAt);
    for (const id of legsOf.get(key) ?? []) legPorts.get(id)?.forEach((x) => used.add(x));
    const label = `From: ${n!.name ?? ""} (${q.node_id})\nTo: ${s!.name ?? ""} (${q.site_id})\n`
      + `Road distance: ${fmt(d, 1)} km (one way${ship ? ", road parts only" : ""})`
      + (ship ? `\nShip: ${order ? order.map((l) => l.map((id) => portAt.get(id)?.name ?? id).join(" – ")).join(", then ") : "yes (ports without coordinates)"}` : "")
      + (q.extra ? `\n${q.extra}` : "");
    const part = (name: string, a: [number, number], b: [number, number]) =>
      features.push({ type: "Feature", geometry: routeOf.get(`${key}\u0000${name}`)?.geometry ?? { type: "LineString", coordinates: [a, b] },
                      properties: { color, width, dashed: false, label } });
    if (ship && order) {
      // road to the first port, the legs by ship (road between legs that do not share a port), road to the site
      const at = (id: string) => xy(portAt.get(id)!);
      part("node", xy(n!), at(order[0][0]));
      order.forEach(([a, b], k) => {
        if (k > 0 && a !== order[k - 1][1]) part(`via${k}`, at(order[k - 1][1]), at(a));
        features.push({ type: "Feature", geometry: { type: "LineString", coordinates: [at(a), at(b)] },
                        properties: { color: "#1c7ed6", width, dashed: true, label } });
      });
      part("site", at(order[order.length - 1][1]), xy(s!));
    } else {
      features.push({ type: "Feature", geometry: routeOf.get(`${key}\u0000`)?.geometry ?? { type: "LineString", coordinates: [xy(n!), xy(s!)] },
                      properties: { color, width, dashed: ship, label } });
    }
  }
  return { lines: { type: "FeatureCollection", features }, usedPorts: ports.filter((r) => used.has(String(r.port_id))) };
}

/** Routes between the chosen nodes and sites of the open case (see pairLines).
 *  Only nodes chosen = to all sites; only sites chosen = from all nodes. shipOnly: only pairs with a ship. */
export function useRouteLines(selNodes: string[], selSites: string[], shipOnly = false): { lines: Lines; usedPorts: Row[] } {
  const { data } = useCase();
  return useMemo(() => {
    if (!data || (!selNodes.length && !selSites.length)) return { lines: { type: "FeatureCollection", features: [] }, usedPorts: [] };
    const ns = new Set(selNodes.length ? selNodes : (data.tables.nodes ?? []).map((r) => String(r.node_id)));
    const ss = new Set(selSites.length ? selSites : (data.tables.sites ?? []).map((r) => String(r.site_id)));
    const ship = new Set((data.tables.sea_paths ?? []).map((r) => `${r.node_id}\u0000${r.site_id}`));
    const pairs = (data.tables.road ?? []).map((r) => ({ node_id: String(r.node_id), site_id: String(r.site_id) }))
      .filter((q) => ns.has(q.node_id) && ss.has(q.site_id) && (!shipOnly || ship.has(`${q.node_id}\u0000${q.site_id}`)));
    return pairLines(data, pairs);
  }, [data, selNodes, selSites, shipOnly]);
}
