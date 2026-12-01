// Search zone on top of GRAPH reachable(). The last confirmed fix is only the starting point of the
// computation; the zone never replaces it.
//
// 1. Snap the fix to the road graph through a uniform grid index (constant work per fix instead of
//    projecting onto every edge of a 121k-edge regional graph).
// 2. Time-bounded Dijkstra forward from the snapped position (core `reachable`): every road stretch the
//    traveller could have reached in the elapsed time at the ТЗ speeds. This is the upper bound.
// 3. Rank it for a search. A vehicle that stopped answering is most often stopped on its planned road, so:
//    priority 1 — the planned route ahead of the fix; priority 2 — reachable stretches within
//    DETOUR_LIMIT_MIN of driving off that route (one multi-source Dijkstra seeded with every node of the
//    route ahead); priority 3 — the rest of the upper bound. Within a priority, sooner-reached first.
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { CsrGraph, GraphEdgeInput } from '@remiel/core/graph';
import { TIME2_PER_MINUTE } from '@remiel/core/graph';
import { parseGraph } from '@remiel/core/parse';
import { fromRoadGraph, reachable } from '@remiel/core/routing';
import { PSP_MAX_ZONE_INTERVALS } from '@remiel/contracts/psp';
import type {
  PspLastConfirmedFix, PspPlan, PspPredictedZone, PspZoneInterval, PspZoneMap, PspZoneMapFeature, PspZonePriority,
} from '@remiel/contracts/psp';
import type { Reachability } from './zone.ts';

type Point = readonly number[];

interface Geometry {
  index: number;
  edge: GraphEdgeInput;
  points: readonly Point[];
}

interface Snap {
  edge: GraphEdgeInput;
  fraction: number;
  distanceM: number;
}

export interface GraphInfo {
  source: string;
  synthetic: boolean;
}

/** A reachability function that can also draw its zones. */
export type GraphReachability = Reachability & {
  map(zone: PspPredictedZone | null, fix: PspLastConfirmedFix | null, plan: PspPlan | null): PspZoneMap;
};

// Speeds that GRAPH reachable() applies (ТЗ speeds by surface), published with every zone.
const SURFACE_SPEED_KMH = { asphalt: 60, gravel: 40, dirt: 30, offroad: 15 };
const OFFROAD_SPEED_KMH = 15;
const EARTH_RADIUS_M = 6_371_000;
const MAX_GRAPH_BYTES = 500 * 1024 * 1024;
/**
 * Default driving time off the planned route that still counts as "near the route" (priority 2): pulling off
 * to camp, to a viewpoint or a well. On the regional graph 10 min keeps priority 2 to a corridor (towns on
 * the way included) instead of half the region; PSP_DETOUR_LIMIT_MIN overrides it (main.ts).
 */
export const DETOUR_LIMIT_MIN = 10;
/** Grid cell of the snapping index, degrees (about 2 km). */
const CELL_DEG = 0.02;
const RADIANS = Math.PI / 180;

function projectToEdge(edge: GraphEdgeInput, points: readonly Point[], origin: (point: Point) => Point): Snap {
  let total = 0;
  let bestDistance = Infinity;
  let bestAlong = 0;
  let [x, y] = origin(points[0]!) as [number, number];
  for (const point of points.slice(1)) {
    const [nextX, nextY] = origin(point) as [number, number];
    const dx = nextX - x;
    const dy = nextY - y;
    const squaredLength = dx * dx + dy * dy;
    const fraction = squaredLength === 0 ? 0 : Math.min(1, Math.max(0, -(x * dx + y * dy) / squaredLength));
    const distance = Math.hypot(x + fraction * dx, y + fraction * dy);
    const length = Math.sqrt(squaredLength);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAlong = total + fraction * length;
    }
    total += length;
    x = nextX;
    y = nextY;
  }
  return { edge, distanceM: bestDistance, fraction: total > 0 ? bestAlong / total : 0 };
}

/** Uniform lon/lat grid over edge bounding boxes. */
class GridIndex {
  private readonly cells = new Map<string, number[]>();
  private readonly geometry: readonly Geometry[];

  constructor(geometry: readonly Geometry[]) {
    this.geometry = geometry;
    geometry.forEach((item, position) => {
      let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [lon, lat] of item.points) {
        west = Math.min(west, lon!); east = Math.max(east, lon!);
        south = Math.min(south, lat!); north = Math.max(north, lat!);
      }
      for (let cx = Math.floor(west / CELL_DEG); cx <= Math.floor(east / CELL_DEG); cx++) {
        for (let cy = Math.floor(south / CELL_DEG); cy <= Math.floor(north / CELL_DEG); cy++) {
          const key = `${cx}:${cy}`;
          const cell = this.cells.get(key);
          if (cell) cell.push(position);
          else this.cells.set(key, [position]);
        }
      }
    });
  }

  /** Every edge whose bounding box comes within `radiusM` of the point. */
  near(lon: number, lat: number, radiusM: number): Geometry[] {
    const dLat = radiusM / (EARTH_RADIUS_M * RADIANS);
    const dLon = dLat / Math.max(0.01, Math.cos(lat * RADIANS));
    const seen = new Set<number>();
    const found: Geometry[] = [];
    for (let cx = Math.floor((lon - dLon) / CELL_DEG); cx <= Math.floor((lon + dLon) / CELL_DEG); cx++) {
      for (let cy = Math.floor((lat - dLat) / CELL_DEG); cy <= Math.floor((lat + dLat) / CELL_DEG); cy++) {
        for (const position of this.cells.get(`${cx}:${cy}`) ?? []) {
          if (seen.has(position)) continue;
          seen.add(position);
          found.push(this.geometry[position]!);
        }
      }
    }
    return found;
  }
}

/**
 * The road the fix lies on. Among edges about as near as the best one (overlapping OSM ways, dual carriageways,
 * within the GPS accuracy) a planned edge wins: the traveller is most likely on the road they planned.
 */
function snapToGraph(index: GridIndex, fix: PspLastConfirmedFix, planned: ReadonlySet<string> = new Set()): Snap[] {
  const scale = EARTH_RADIUS_M * RADIANS;
  const lonScale = Math.cos(fix.lat * RADIANS) * scale;
  const origin = (point: Point): Point =>
    [((point[0]! - fix.lon + 540) % 360 - 180) * lonScale, (point[1]! - fix.lat) * scale];
  const radius = Math.max(fix.accuracy_m, 50);
  const candidates: Snap[] = [];
  for (const { edge, points } of index.near(fix.lon, fix.lat, radius)) {
    const candidate = projectToEdge(edge, points, origin);
    if (candidate.distanceM <= radius) candidates.push(candidate);
  }
  // Ties go to the smaller edge ID, so the result does not depend on the order of the index.
  candidates.sort((a, b) => a.distanceM - b.distanceM || (String(a.edge.id) < String(b.edge.id) ? -1 : 1));
  const best = candidates[0];
  if (!best) return [];
  const tolerance = best.distanceM + Math.max(5, Math.min(fix.accuracy_m, 50) / 2);
  const first = candidates.find(candidate => candidate.distanceM <= tolerance && planned.has(String(candidate.edge.id))) ?? best;
  // Opposite travel is represented by a reverse directed edge in the source graph.
  const reverse = candidates.find(candidate =>
    candidate !== first && candidate.edge.from === first.edge.to && candidate.edge.to === first.edge.from);
  return reverse ? [first, reverse] : [first];
}

/** Binary min-heap of (key, node) on typed arrays: the multi-source Dijkstra's queue. */
class Heap {
  private keys = new Float64Array(64);
  private values = new Int32Array(64);
  size = 0;

  push(key: number, value: number): void {
    if (this.size === this.keys.length) {
      const keys = new Float64Array(this.size * 2); keys.set(this.keys); this.keys = keys;
      const values = new Int32Array(this.size * 2); values.set(this.values); this.values = values;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent]! <= key) break;
      this.keys[i] = this.keys[parent]!; this.values[i] = this.values[parent]!; i = parent;
    }
    this.keys[i] = key; this.values[i] = value;
  }

  /** Removes the minimum; returns its node, and its key in `key`. */
  pop(): number {
    const top = this.values[0]!;
    this.key = this.keys[0]!;
    const key = this.keys[--this.size]!;
    const value = this.values[this.size]!;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= this.size) break;
      if (child + 1 < this.size && this.keys[child + 1]! < this.keys[child]!) child++;
      if (this.keys[child]! >= key) break;
      this.keys[i] = this.keys[child]!; this.values[i] = this.values[child]!; i = child;
    }
    this.keys[i] = key; this.values[i] = value;
    return top;
  }

  key = 0;
}

/** Driving time (graph time units) from the nearest of `sources`, bounded by `limit`; Infinity beyond it. */
function multiSourceDistances(graph: CsrGraph, sources: Iterable<number>, limit: number): Float64Array {
  const distances = new Float64Array(graph.nodeIds.length).fill(Infinity);
  const heap = new Heap();
  for (const source of sources) {
    if (distances[source] === 0) continue;
    distances[source] = 0;
    heap.push(0, source);
  }
  while (heap.size > 0) {
    const node = heap.pop();
    const distance = heap.key;
    if (distance !== distances[node]) continue;
    const edges = graph.out(node);
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      const candidate = distance + graph.time2[edge]!;
      const target = graph.to[edge]!;
      if (candidate <= limit && candidate < distances[target]!) {
        distances[target] = candidate;
        heap.push(candidate, target);
      }
    }
  }
  return distances;
}

function haversineM(a: Point, b: Point): number {
  const dLat = (b[1]! - a[1]!) * RADIANS;
  const dLon = (b[0]! - a[0]!) * RADIANS;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1]! * RADIANS) * Math.cos(b[1]! * RADIANS) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

const round5 = (value: number) => Math.round(value * 1e5) / 1e5;

/** The part of a polyline between two fractions of its length. */
export function slicePolyline(points: readonly Point[], fromFrac: number, toFrac: number): [number, number][] {
  const steps = points.slice(1).map((point, i) => haversineM(points[i]!, point));
  const total = steps.reduce((sum, step) => sum + step, 0);
  const at = (i: number, part: number): [number, number] => {
    const [a, b] = [points[i]!, points[i + 1]!];
    return [round5(a[0]! + (b[0]! - a[0]!) * part), round5(a[1]! + (b[1]! - a[1]!) * part)];
  };
  if (points.length < 2 || total === 0) return [];
  const [from, to] = [fromFrac * total, toFrac * total];
  const out: [number, number][] = [];
  let travelled = 0;
  steps.forEach((step, i) => {
    const [start, end] = [travelled, travelled + step];
    travelled = end;
    if (end < from || start > to || step === 0) return;
    if (!out.length) out.push(at(i, Math.max(0, (from - start) / step)));
    out.push(at(i, Math.min(1, (to - start) / step)));
  });
  return out.length > 1 ? out : [];
}

export function graphReachability(graph: CsrGraph, info: GraphInfo, detourLimitMin = DETOUR_LIMIT_MIN): GraphReachability {
  const geometry = graph.edges.flatMap((edge, index): Geometry[] => {
    if (edge.surface == null) return [];
    if (edge.geometry && edge.geometry.coordinates.length >= 2) return [{ index, edge, points: edge.geometry.coordinates }];
    const from = graph.coordinateOf(edge.from);
    const to = graph.coordinateOf(edge.to);
    return from && to ? [{ index, edge, points: [from, to] }] : [];
  });
  if (!geometry.length) throw new Error('PSP graph has no edges with both a known surface and snappable geometry');
  const grid = new GridIndex(geometry);
  const pointsByEdge = new Map(geometry.map(item => [item.index, item.points]));
  const detourLimit = detourLimitMin * TIME2_PER_MINUTE;

  type Ranked = { interval: PspZoneInterval; lengthM: number };
  /** The whole ranked zone, in search order (not capped). */
  function rank(fix: PspLastConfirmedFix, elapsedSeconds: number, plan: PspPlan):
    { found: Ranked[]; totalM: number; kmByPriority: Record<'1' | '2' | '3', number>; started: number } | 'fix_outside_graph' {
    const started = performance.now();
    const snaps = snapToGraph(grid, fix, new Set(plan.edge_ids.map(String)));
    if (!snaps.length) return 'fix_outside_graph';
    const segments = new Map<number, [number, number][]>();
    // Travel time (minutes) at which each node was first reached, over all snapped directions.
    const arrival = new Map<string, number>();
    for (const { edge, fraction } of snaps) {
      const result = reachable(graph, { edge: edge.id, fraction }, elapsedSeconds / 60);
      if (!result) continue;
      for (const { id, t_min } of result.reached_nodes) {
        arrival.set(String(id), Math.min(t_min, arrival.get(String(id)) ?? Infinity));
      }
      for (const interval of result.edge_intervals) {
        const index = graph.edgeIndex(interval.edge_id);
        if (index === undefined || interval.from_frac >= interval.to_frac) continue;
        const group = segments.get(index);
        if (group) group.push([interval.from_frac, interval.to_frac]);
        else segments.set(index, [[interval.from_frac, interval.to_frac]]);
      }
    }

    // The planned route from the fix onward: from the first planned edge the fix lies on. A fix off the
    // plan keeps the whole plan first: the traveller may have gone back to it or not yet joined it.
    const routeEdges = new Set(plan.edge_ids);
    const snapIds = new Set(snaps.map(snap => String(snap.edge.id)));
    const start = plan.edge_ids.findIndex(id => snapIds.has(String(id)));
    const ahead = new Set(plan.edge_ids.slice(Math.max(0, start)).map(String));
    const sources = new Set<number>();
    for (const id of ahead) {
      const index = graph.edgeIndex(id);
      if (index !== undefined) { sources.add(graph.from[index]!); sources.add(graph.to[index]!); }
    }
    for (const { edge } of snaps) {
      const index = graph.edgeIndex(edge.id);
      if (index !== undefined) sources.add(graph.to[index]!);
    }
    const detour = multiSourceDistances(graph, sources, detourLimit);

    const found: Ranked[] = [];
    const kmByPriority = { '1': 0, '2': 0, '3': 0 };
    let totalM = 0;
    for (const [index, group] of segments) {
      const edge = graph.edges[index]!;
      const edgeId = String(edge.id);
      const lengthM = edge.len * 1000;
      group.sort((a, b) => a[0] - b[0]);
      const merged: [number, number][] = [];
      for (const [from, to] of group) {
        const previous = merged.at(-1);
        if (previous && previous[1] >= from) previous[1] = Math.max(previous[1], to);
        else merged.push([from, to]);
      }
      const snapped = snaps.some(snap => snap.edge === edge);
      // The snapped edge is entered mid-way, before its start node has any arrival time.
      const reach = snapped ? 0 : arrival.get(String(edge.from)) ?? 0;
      // Off the route, an edge is near it only as far as DETOUR_LIMIT_MIN of driving reaches: a long side road
      // splits into a priority-2 start and a priority-3 rest.
      const offRoute = snapped ? 0 : detour[graph.from[index]!]!;
      const time = graph.time2[index]!;
      // Fraction of the edge drivable within the limit, from where the edge is entered (its start, or the fix).
      const nearFrac = offRoute > detourLimit ? 0
        : time > 0 && Number.isFinite(time) ? (detourLimit - offRoute) / time : 1;
      const add = (from: number, to: number, priority: PspZonePriority, reachMin: number) => {
        if (to <= from) return;
        const stretchM = (to - from) * lengthM;
        totalM += stretchM;
        kmByPriority[priority] += stretchM / 1000;
        found.push({
          interval: {
            edge_id: edgeId, from_m: from * lengthM, to_m: to * lengthM, on_planned_route: routeEdges.has(edgeId),
            priority, reach_min: Math.round(reachMin * 10) / 10,
          },
          lengthM: stretchM,
        });
      };
      const minutes = Number.isFinite(time) ? time / TIME2_PER_MINUTE : 0;
      for (const [from, to] of merged) {
        if (ahead.has(edgeId)) add(from, to, 1, reach);
        else {
          const entered = snapped ? from : 0;
          const split = Math.max(from, Math.min(to, entered + nearFrac));
          add(from, split, 2, reach);
          add(split, to, 3, reach + (split - entered) * minutes);
        }
      }
    }
    // Where to search first comes first; a regional graph can yield >100k intervals, so the list is capped.
    found.sort((a, b) => a.interval.priority! - b.interval.priority! || a.interval.reach_min! - b.interval.reach_min!
      || (a.interval.edge_id < b.interval.edge_id ? -1 : a.interval.edge_id > b.interval.edge_id ? 1 : 0)
      || a.interval.from_m - b.interval.from_m);
    return { found, totalM, kmByPriority, started };
  }

  const reachability: Reachability = (fix, elapsedSeconds, plan) => {
    // A fictional graph must never produce a search zone for a real trip.
    if (info.synthetic && !plan.synthetic) return 'graph_unavailable';
    const ranked = rank(fix, elapsedSeconds, plan);
    if (typeof ranked === 'string') return ranked;
    const { found, totalM, kmByPriority, started } = ranked;
    const listed = found.slice(0, PSP_MAX_ZONE_INTERVALS);
    const round3 = (value: number) => Math.round(value * 1000) / 1000;
    return {
      source: info.source, method: 'time_bounded_dijkstra', synthetic: info.synthetic,
      assumptions: { vmax_by_surface_kmh: SURFACE_SPEED_KMH, v_offroad_kmh: OFFROAD_SPEED_KMH, stops: 'ignored_upper_bound' },
      intervals: listed.map(item => item.interval), intervals_total: found.length,
      intervals_truncated: listed.length < found.length,
      offgraph_radius_m: elapsedSeconds * OFFROAD_SPEED_KMH / 3.6,
      total_km: totalM / 1000,
      ranking: {
        method: 'route_ahead_then_detour', detour_limit_min: detourLimitMin,
        km_by_priority: { '1': round3(kmByPriority['1']), '2': round3(kmByPriority['2']), '3': round3(kmByPriority['3']) },
        compute_ms: Math.round(performance.now() - started),
      },
    };
  };

  function map(zone: PspPredictedZone | null, fix: PspLastConfirmedFix | null, plan: PspPlan | null): PspZoneMap {
    const features: PspZoneMapFeature[] = [];
    // The plan as two lines at most: the part already driven (before the road of the fix) and the part ahead.
    // Consecutive edges are joined, so a 300-edge route is two features, not 300.
    const planned = new Set((plan?.edge_ids ?? []).map(String));
    let startIndex = -1;
    if (fix && planned.size) {
      const snapped = new Set(snapToGraph(grid, fix, planned).map(snap => String(snap.edge.id)));
      startIndex = (plan?.edge_ids ?? []).findIndex(id => snapped.has(String(id)));
    }
    const parts: { part: 'passed' | 'ahead'; coordinates: [number, number][] }[] = [];
    (plan?.edge_ids ?? []).forEach((id, i) => {
      const index = graph.edgeIndex(id);
      const points = index === undefined ? undefined : pointsByEdge.get(index);
      if (!points) return;
      const coordinates = slicePolyline(points, 0, 1);
      if (coordinates.length < 2) return;
      const part = startIndex > 0 && i < startIndex ? 'passed' : 'ahead';
      const last = parts.at(-1);
      const tail = last?.coordinates.at(-1);
      if (last && last.part === part && tail && tail[0] === coordinates[0]![0] && tail[1] === coordinates[0]![1]) {
        last.coordinates.push(...coordinates.slice(1));
      } else parts.push({ part, coordinates });
    });
    if (!parts.length && plan?.path && plan.path.length > 1) {
      parts.push({ part: 'ahead', coordinates: plan.path.map(point => [round5(point.lon), round5(point.lat)]) });
    }
    for (const { part, coordinates } of parts) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { role: 'plan', part } });
    }
    const start = parts[0]?.coordinates[0];
    const finish = parts.at(-1)?.coordinates.at(-1);
    if (start) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: start }, properties: { role: 'plan_end', end: 'start' } });
    if (finish) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: finish }, properties: { role: 'plan_end', end: 'finish' } });
    // The stored zone lists at most PSP_MAX_ZONE_INTERVALS stretches; the map recomputes the whole zone for the
    // same fix, elapsed time and plan, so every reachable road is drawn. One multi-line per priority, coordinates
    // to 4 decimals (about 10 m) and each road drawn once even when both directions are reachable.
    const full = zone && fix && plan && !(info.synthetic && !plan.synthetic) ? rank(fix, zone.elapsed_s, plan) : null;
    const intervals = full && typeof full !== 'string' ? full.found.map(item => item.interval) : zone?.intervals ?? [];
    const lines: Record<PspZonePriority, [number, number][][]> = { 1: [], 2: [], 3: [] };
    const kmDrawn: Record<PspZonePriority, number> = { 1: 0, 2: 0, 3: 0 };
    const drawn = new Set<string>();
    const q4 = (value: number) => Math.round(value * 1e4) / 1e4;
    for (const interval of intervals) {
      const index = graph.edgeIndex(interval.edge_id);
      const points = index === undefined ? undefined : pointsByEdge.get(index);
      const lengthM = index === undefined ? 0 : graph.edges[index]!.len * 1000;
      if (!points || !(lengthM > 0)) continue;
      const coordinates: [number, number][] = [];
      for (const [lon, lat] of slicePolyline(points, interval.from_m / lengthM, interval.to_m / lengthM)) {
        const point: [number, number] = [q4(lon), q4(lat)];
        const last = coordinates.at(-1);
        if (!last || last[0] !== point[0] || last[1] !== point[1]) coordinates.push(point);
      }
      if (coordinates.length < 2) continue;
      const key = coordinates.map(point => point.join(',')).join(';');
      const reverse = [...coordinates].reverse().map(point => point.join(',')).join(';');
      if (drawn.has(key) || drawn.has(reverse)) continue;
      drawn.add(key);
      const priority = interval.priority ?? 3;
      lines[priority].push(coordinates);
      kmDrawn[priority] += (interval.to_m - interval.from_m) / 1000;
    }
    for (const priority of [3, 2, 1] as const) {
      if (lines[priority].length) {
        features.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines[priority] },
          properties: { role: 'zone', priority, km: Math.round(kmDrawn[priority] * 10) / 10 } });
      }
    }
    if (fix) {
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [round5(fix.lon), round5(fix.lat)] },
        properties: { role: 'fix', accuracy_m: fix.accuracy_m, received_at_ms: fix.received_at_ms } });
    }
    const filled = features.filter(feature => feature.geometry.type !== 'LineString' || feature.geometry.coordinates.length > 1);
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const feature of filled) {
      const coordinates = feature.geometry.type === 'Point' ? [feature.geometry.coordinates]
        : feature.geometry.type === 'MultiLineString' ? feature.geometry.coordinates.flat() : feature.geometry.coordinates;
      for (const [lon, lat] of coordinates) {
        west = Math.min(west, lon); east = Math.max(east, lon); south = Math.min(south, lat); north = Math.max(north, lat);
      }
    }
    return {
      type: 'FeatureCollection', bbox: filled.length ? [west, south, east, north] : null,
      generated_at_ms: zone?.generated_at_ms ?? null, elapsed_s: zone?.elapsed_s ?? null,
      synthetic: zone?.synthetic ?? info.synthetic, features: filled,
    };
  }

  return Object.assign(reachability, { map });
}

/** Loads a CORE GeoJSON road graph (competition graph or DATA-GEO roads.geojson), plain or gzipped. */
export function loadGraphReachability(path: string, detourLimitMin = DETOUR_LIMIT_MIN): {
  reachability: GraphReachability; info: GraphInfo & { edges: number };
} {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > MAX_GRAPH_BYTES) throw new Error('PSP_GRAPH_PATH must be a file of at most 500 MiB');
  const file = readFileSync(path);
  const text = (path.endsWith('.gz') ? gunzipSync(file, { maxOutputLength: MAX_GRAPH_BYTES }) : file).toString('utf8');
  const document = JSON.parse(text) as { synthetic?: unknown; attribution?: unknown } | null;
  const road = parseGraph(document);
  if (!road.edges.length) throw new Error('PSP_GRAPH_PATH contains no graph edges');
  const graph = fromRoadGraph(road);
  const attribution = typeof document?.attribution === 'string' ? ' ' + document.attribution : '';
  const info = {
    source: `${basename(path)}#${road.fingerprint}${attribution}`.slice(0, 200),
    synthetic: document?.synthetic === true,
  };
  return { reachability: graphReachability(graph, info, detourLimitMin), info: { ...info, edges: graph.edges.length } };
}
