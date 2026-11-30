// Search zone on top of GRAPH reachable(). The last confirmed fix is only the starting point of the
// computation; the zone never replaces it.
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { CsrGraph, GraphEdgeInput } from '@remiel/core/graph';
import { parseGraph } from '@remiel/core/parse';
import { fromRoadGraph, reachable } from '@remiel/core/routing';
import { PSP_MAX_ZONE_INTERVALS } from '@remiel/contracts/psp';
import type { PspLastConfirmedFix, PspZoneInterval } from '@remiel/contracts/psp';
import type { Reachability } from './zone.ts';

type Point = readonly number[];

interface Geometry {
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

// Speeds that GRAPH reachable() applies (ТЗ speeds by surface), published with every zone.
const SURFACE_SPEED_KMH = { asphalt: 60, gravel: 40, dirt: 30, offroad: 15 };
const OFFROAD_SPEED_KMH = 15;
const EARTH_RADIUS_M = 6_371_000;
const MAX_GRAPH_BYTES = 500 * 1024 * 1024;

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

function snapToGraph(geometry: readonly Geometry[], fix: PspLastConfirmedFix): Snap[] {
  const radians = Math.PI / 180;
  const scale = EARTH_RADIUS_M * radians;
  const lonScale = Math.cos(fix.lat * radians) * scale;
  const origin = (point: Point): Point =>
    [((point[0]! - fix.lon + 540) % 360 - 180) * lonScale, (point[1]! - fix.lat) * scale];
  const radius = Math.max(fix.accuracy_m, 50);
  const candidates: Snap[] = [];
  for (const { edge, points } of geometry) {
    const candidate = projectToEdge(edge, points, origin);
    if (candidate.distanceM <= radius) candidates.push(candidate);
  }
  candidates.sort((a, b) => a.distanceM - b.distanceM);
  const first = candidates[0];
  if (!first) return [];
  // Opposite travel is represented by a reverse directed edge in the source graph.
  const reverse = candidates.find(candidate =>
    candidate !== first && candidate.edge.from === first.edge.to && candidate.edge.to === first.edge.from);
  return reverse ? [first, reverse] : [first];
}

export function graphReachability(graph: CsrGraph, info: GraphInfo): Reachability {
  const geometry = graph.edges.flatMap((edge): Geometry[] => {
    if (edge.surface == null) return [];
    if (edge.geometry && edge.geometry.coordinates.length >= 2) return [{ edge, points: edge.geometry.coordinates }];
    const from = graph.coordinateOf(edge.from);
    const to = graph.coordinateOf(edge.to);
    return from && to ? [{ edge, points: [from, to] }] : [];
  });
  if (!geometry.length) throw new Error('PSP graph has no edges with both a known surface and snappable geometry');
  return (fix, elapsedSeconds, plan) => {
    // A fictional graph must never produce a search zone for a real trip.
    if (info.synthetic && !plan.synthetic) return 'graph_unavailable';
    const snaps = snapToGraph(geometry, fix);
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
    const routeEdges = new Set(plan.edge_ids);
    const found: { interval: PspZoneInterval; arrival: number }[] = [];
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
      for (const [from, to] of merged) {
        totalM += (to - from) * lengthM;
        found.push({
          interval: {
            edge_id: edgeId, from_m: from * lengthM, to_m: to * lengthM, on_planned_route: routeEdges.has(edgeId),
          },
          // The snapped edge is entered mid-way, before its start node has any arrival time.
          arrival: snaps.some(snap => snap.edge === edge) ? 0 : arrival.get(String(edge.from)) ?? 0,
        });
      }
    }
    // A regional graph can yield >100k intervals. Keep the planned route first, then the soonest reached.
    const listed = found.length <= PSP_MAX_ZONE_INTERVALS ? found : [...found].sort((a, b) =>
      Number(b.interval.on_planned_route) - Number(a.interval.on_planned_route) || a.arrival - b.arrival)
      .slice(0, PSP_MAX_ZONE_INTERVALS);
    return {
      source: info.source, method: 'time_bounded_dijkstra', synthetic: info.synthetic,
      assumptions: { vmax_by_surface_kmh: SURFACE_SPEED_KMH, v_offroad_kmh: OFFROAD_SPEED_KMH, stops: 'ignored_upper_bound' },
      intervals: listed.map(item => item.interval), intervals_total: found.length,
      intervals_truncated: listed.length < found.length,
      offgraph_radius_m: elapsedSeconds * OFFROAD_SPEED_KMH / 3.6,
      total_km: totalM / 1000,
    };
  };
}

/** Loads a CORE GeoJSON road graph (competition graph or DATA-GEO roads.geojson), plain or gzipped. */
export function loadGraphReachability(path: string): { reachability: Reachability; info: GraphInfo & { edges: number } } {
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
  return { reachability: graphReachability(graph, info), info: { ...info, edges: graph.edges.length } };
}
