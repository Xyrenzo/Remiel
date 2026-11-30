import type { ConfirmedLocationFix, LocationFix, ReachabilityZone, RouteProgressEstimate } from '@remiel/contracts/predict';
import { TIME2_PER_MINUTE, type CsrGraph, type GraphId } from '@remiel/core/graph';
import { reachable } from '@remiel/core/routing';
import { PLANNING_SPEED_KMH } from '../eta/index.ts';
import { validLocationFix } from './fix.ts';
import { NANO_KM_PER_M } from './graph.ts';
import { closestRouteMatch, matchProjection, matchRadiusM, roadGeometry, type RoadGeometry, type RouteMatchEdge } from './match.ts';

export { coverageForRoute, graphFromGeoRoads, type PredictRoadGraph } from './graph.ts';

/** Project observed fixes onto an ordered route for progress and coverage lookahead. */
export function createRouteMatcher(graph: CsrGraph, edgeIds: readonly GraphId[]) {
  const route: RouteMatchEdge[] = [];
  let start = 0;
  for (const id of edgeIds) {
    const edge = graph.edgeIndex(id);
    if (edge === undefined || !Number.isFinite(graph.lengthNkm[edge])) return null;
    const road = roadGeometry(graph, edge);
    const length = graph.lengthNkm[edge]! / NANO_KM_PER_M;
    if (road) route.push({ road, length, start });
    start += length;
  }
  return (fix: LocationFix, previousProgressM?: number): RouteProgressEstimate | null => {
    if (!validLocationFix(fix)) return null;
    const previous = Number.isFinite(previousProgressM) ? previousProgressM! : 0;
    const match = closestRouteMatch(fix, route, previous);
    return match ? {
      kind: 'map_match', edge_id: String(graph.edges[match.index]!.id), edge_fraction: match.fraction,
      route_progress_m: match.progress, distance_from_fix_m: match.distance,
    } : null;
  };
}

type Match = { road: RoadGeometry; fraction: number; distance: number };
type Interval = ReachabilityZone['intervals'][number];

/** Build once per graph. Search starts from the nearest road and its mapped reciprocal direction. */
export function createLocationPredictor(graph: CsrGraph, source: string) {
  if (!source.trim()) throw new TypeError('Location prediction requires a graph source');
  const roads: RoadGeometry[] = [];
  for (let index = 0; index < graph.edges.length; index++) {
    if (!Number.isFinite(graph.time2[index])) continue;
    const geometry = roadGeometry(graph, index);
    if (geometry) roads.push(geometry);
  }
  const compare = (a: Match, b: Match): number =>
    a.distance - b.distance || graph.edgeRank[a.road.index]! - graph.edgeRank[b.road.index]!;
  return (
    confirmed: ConfirmedLocationFix | null, nowServerMs: number, routeEdgeIds: readonly GraphId[] = [],
  ): ReachabilityZone | null => {
    if (!confirmed || !validLocationFix(confirmed.fix) || !Number.isSafeInteger(confirmed.seq) || confirmed.seq <= 0 ||
      !Number.isSafeInteger(confirmed.received_at_server_ms) || confirmed.received_at_server_ms < 0 ||
      !Number.isSafeInteger(nowServerMs) || nowServerMs < confirmed.received_at_server_ms) return null;

    const elapsed = (nowServerMs - confirmed.received_at_server_ms) / 1_000;
    const budgetMinutes = elapsed / 60;
    if (!Number.isSafeInteger(Math.round(budgetMinutes * TIME2_PER_MINUTE))) return null;
    const project = matchProjection(confirmed.fix);
    const matches: Match[] = [];
    for (const road of roads) {
      const match = project(road);
      if (match) matches.push({ ...match, road });
    }
    matches.sort(compare);
    const first = matches[0];
    const starts: Match[] = [];
    if (first) {
      starts.push(first);
      const edge = graph.edges[first.road.index]!;
      const reverse = matches.find(({ road }) => {
        const other = graph.edges[road.index]!;
        return road.index !== first.road.index && other.from === edge.to && other.to === edge.from;
      });
      if (reverse) starts.push(reverse);
    }

    const route = new Set(routeEdgeIds.map(String));
    const groups = new Map<GraphId, Interval[]>();
    for (const { road, fraction } of starts) {
      const reach = reachable(graph, { edge: graph.edges[road.index]!.id, fraction }, budgetMinutes);
      for (const interval of reach?.edge_intervals ?? []) {
        const index = graph.edgeIndex(interval.edge_id)!;
        const length = graph.lengthNkm[index]! / NANO_KM_PER_M;
        if (length <= 0 || interval.from_frac >= interval.to_frac) continue;
        const id = String(interval.edge_id);
        const slice = {
          edge_id: id, from_m: interval.from_frac * length, to_m: interval.to_frac * length,
          on_planned_route: route.has(id),
        };
        const group = groups.get(interval.edge_id);
        if (group) group.push(slice);
        else groups.set(interval.edge_id, [slice]);
      }
    }
    const intervals: Interval[] = [];
    for (const group of groups.values()) {
      group.sort((a, b) => a.from_m - b.from_m);
      let previous: Interval | undefined;
      for (const item of group) {
        if (previous && previous.to_m >= item.from_m) previous.to_m = Math.max(previous.to_m, item.to_m);
        else {
          intervals.push(item);
          previous = item;
        }
      }
    }
    intervals.sort((a, b) => Number(b.on_planned_route) - Number(a.on_planned_route));
    return {
      kind: 'prediction', status: 'inferred', confidence: null, source,
      method: first ? 'time_bounded_dijkstra' : 'offgraph_buffer_only',
      generated_at_server_ms: nowServerMs, elapsed_s: elapsed, last_confirmed: confirmed,
      intervals,
      offgraph_radius_m: confirmed.fix.acc_m + PLANNING_SPEED_KMH.offroad * elapsed / 3.6,
      total_km: intervals.reduce((total, interval) => total + interval.to_m - interval.from_m, 0) / 1_000,
      assumptions: {
        vmax_by_surface_kmh: PLANNING_SPEED_KMH, offroad_speed_kmh: PLANNING_SPEED_KMH.offroad,
        match_radius_m: matchRadiusM(confirmed.fix), stops: 'ignored',
      },
    };
  };
}
