import { TIME2_PER_MINUTE, compareGraphIds, type CsrGraph, type GraphId } from '../graph/index.ts';
import { dijkstra, type DistanceQuery } from './search.ts';
import { dijkstraBackend, type ShortestPathBackend } from './shortest.ts';

export type RouteFix =
  | { readonly node: GraphId }
  | { readonly edge: GraphId; readonly fraction: number };

export interface EdgeInterval {
  readonly edge_id: GraphId;
  readonly from_frac: number;
  readonly to_frac: number;
}

export interface Reachability {
  readonly reached_nodes: readonly { readonly id: GraphId; readonly t_min: number }[];
  readonly edge_intervals: readonly EdgeInterval[];
}

export function minutesToTime2(minutes: number): number {
  const value = Math.round(minutes * TIME2_PER_MINUTE);
  if (minutes < 0 || !Number.isSafeInteger(value)) {
    throw new RangeError(`Invalid or unrepresentable duration: ${minutes} minutes`);
  }
  return value || 0;
}

/** Directed edge intervals reachable from a node or an exact fraction along a directed edge. */
export function reachable(
  graph: CsrGraph,
  fix: RouteFix,
  budgetMinutes: number,
  backend: ShortestPathBackend = dijkstraBackend,
): Reachability | null {
  const budget = minutesToTime2(budgetMinutes);
  const nodes: { id: GraphId; t_min: number }[] = [];
  const intervals: { edge: number; start: number; end: number }[] = [];
  let source: number | undefined;
  let initialDistance = 0;
  if ('node' in fix) {
    source = graph.nodeIndex(fix.node);
    if (source === undefined) return null;
  } else {
    const edge = graph.edgeIndex(fix.edge);
    if (edge === undefined) return null;
    const { fraction } = fix;
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
      throw new RangeError(`Invalid edge fraction: ${fraction}`);
    }
    const time = graph.time2[edge]!;
    const remaining = fraction === 1 ? 0 : Math.round((1 - fraction) * time);
    intervals.push({
      edge, start: fraction,
      end: remaining <= budget ? 1 : Math.min(1, fraction + budget / time),
    });
    if (fraction === 0) {
      source = graph.from[edge]!;
    } else if (remaining <= budget) {
      source = graph.to[edge]!;
      initialDistance = remaining;
    }
  }

  function collect(node: number, distance: number): void {
    nodes.push({ id: graph.nodeIds[node]!, t_min: distance / TIME2_PER_MINUTE });
    const edges = graph.out(node);
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      const time = graph.time2[edge]!;
      if (time === Infinity) continue;
      const remaining = budget - distance;
      intervals.push({ edge, start: 0, end: time <= remaining ? 1 : remaining / time });
    }
  }
  if (source !== undefined) {
    const query: DistanceQuery = {
      graph, source, direction: 'forward', weights: graph.time2, maxDistance: budget, initialDistance,
    };
    if (backend === dijkstraBackend) {
      dijkstra(query, undefined, collect);
    } else {
      backend.distances(query).forEach((distance, node) => {
        if (distance <= budget) collect(node, distance);
      });
    }
  }

  nodes.sort((a, b) => a.t_min - b.t_min || compareGraphIds(a.id, b.id, graph.numericNodeIds));
  intervals.sort((a, b) => graph.edgeRank[a.edge]! - graph.edgeRank[b.edge]! || a.start - b.start);
  const merged: { edge: number; start: number; end: number }[] = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last?.edge === interval.edge && last.end >= interval.start) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push(interval);
    }
  }
  return {
    reached_nodes: nodes,
    edge_intervals: merged.map(interval => ({
      edge_id: graph.edges[interval.edge]!.id, from_frac: interval.start, to_frac: interval.end,
    })),
  };
}
