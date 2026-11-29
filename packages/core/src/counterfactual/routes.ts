// What-if routes: GRAPH routing (@remiel/core/routing) behind CORE's RouterPort, so that CORE's builder
// rebuilds the whole trip on another path and `assess` verifies it again.

import { createNavigationRouter, type EdgeWeather, type RoutingOptions } from '../routing/index.ts';
import type { RoadGraph } from '../parse/graph.ts';
import type { RouterPort } from '../model/router.ts';
import { nanoToNumber } from '../num/index.ts';
import { knownEdges } from '../risk/observations.ts';
import type { TripEvaluation } from '../risk/types.ts';
import type { RouteAlternative } from './changes.ts';

type Navigation = ReturnType<typeof createNavigationRouter>;
type Pick = (navigation: Navigation, from: string, to: string, approach?: readonly number[]) =>
  { edgeIndices: readonly number[]; lengthNkm: number } | null;

function port(name: string, road: RoadGraph, navigation: Navigation, pick: Pick): RouterPort {
  return {
    name,
    lexShortest(graph, from, to, approach) {
      for (const node of [from, to]) {
        if (!graph.nodes.has(node)) return { ok: false, reason: 'unknown_node', node };
      }
      if (from === to) return { ok: true, edges: [], length_nkm: 0 };
      const path = pick(graph === road ? navigation : createNavigationRouter(graph), from, to, approach);
      if (!path) return { ok: false, reason: 'unreachable' };
      return { ok: true, edges: path.edgeIndices, length_nkm: path.lengthNkm };
    },
  };
}

/** Weather the Safest cost needs: the values CORE resolved on the baseline, else the trip-wide values. */
function weatherOf(baseline: TripEvaluation): RoutingOptions['weatherForEdge'] {
  const visited = new Map<string, EdgeWeather>();
  for (const edge of knownEdges(baseline)) {
    const { rain_72h_mm: rain, gust_m_s: gust } = edge.weather;
    const previous = visited.get(edge.edge_id);
    const worst = (a: number | null | undefined, b: number | null) =>
      a == null ? b : b === null ? a : Math.max(a, b);
    visited.set(edge.edge_id, {
      rainMm72h: worst(previous?.rainMm72h, rain.value.known ? nanoToNumber(rain.value.value) : null),
      windGustMps: worst(previous?.windGustMps, gust.value.known ? nanoToNumber(gust.value.value) : null),
    });
  }
  const trip = baseline.input.weather;
  const number = (value: string | null | undefined) => value == null ? null : Number(value);
  const fallback = { rainMm72h: number(trip?.rain_72h_mm), windGustMps: number(trip?.gust_m_s) };
  return edge => visited.get(String(edge.id)) ?? fallback;
}

/**
 * Safest first, then the 2nd…k-th shortest path of every leg. A leg with fewer paths keeps its last one.
 * The routing mode only proposes a path; whether it is safer is decided by `assess` on the rebuilt trip.
 */
export function routeAlternatives(
  graph: RoadGraph, baseline: TripEvaluation, alternatives = 3, navigation = createNavigationRouter(graph),
): RouteAlternative[] {
  const options: RoutingOptions = {
    weatherForEdge: weatherOf(baseline),
    ...(baseline.vehicle.four_wd.known && { has4wd: baseline.vehicle.four_wd.value }),
  };
  const result: RouteAlternative[] = [{
    id: 'safest', mode: 'Safest',
    router: port('graph-safest', graph, navigation,
      (router, from, to, approach) => router.route(from, to, 'safest', options, approach)),
  }];
  for (let rank = 2; rank <= alternatives; rank += 1) {
    result.push({
      id: `alternative-${rank}`, mode: 'Alternative',
      router: port(`graph-alternative-${rank}`, graph, navigation,
        (router, from, to, approach) => router.alternatives(from, to, rank, {}, approach).at(-1) ?? null),
    });
  }
  return result;
}
