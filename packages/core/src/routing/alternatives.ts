import type { CsrGraph, GraphId } from '../graph/index.ts';
import { modeWeights, type AdditiveMode, type RoutingOptions } from './modes.ts';
import { compareEdgeSequences, routeFromEdges, shortestByWeight, type Route } from './shortest.ts';

export interface AlternativeOptions extends RoutingOptions {
  readonly mode?: AdditiveMode;
}

/** Yen's K shortest loopless paths, ordered by objective cost and then edge ID sequence. */
export function kAlternatives(
  graph: CsrGraph,
  from: GraphId,
  to: GraphId,
  k: number,
  options: AlternativeOptions = {},
): readonly Route[] {
  if (!Number.isSafeInteger(k) || k < 0) throw new RangeError(`Invalid alternative count: ${k}`);
  const source = graph.nodeIndex(from);
  const target = graph.nodeIndex(to);
  if (k === 0 || source === undefined || target === undefined) return [];
  const weights = modeWeights(graph, options.mode ?? 'shortest', options);
  const first = shortestByWeight(graph, source, target, weights, options.backend);
  if (!first) return [];

  const accepted = [first];
  const visitedPaths = new Set([first.edgeIndices.join(',')]);
  const candidates: Route[] = [];
  while (accepted.length < k) {
    const previous = accepted.at(-1)!;
    const prefix: number[] = [];
    const forbiddenNodes = new Set<number>();
    let samePrefix = accepted;
    let spur = source;
    let prefixCost = 0;
    for (const [i, edge] of previous.edgeIndices.entries()) {
      const forbiddenEdges = new Set(samePrefix.map(path => path.edgeIndices[i]));
      const suffix = shortestByWeight(graph, spur, target, weights, options.backend,
        next => !forbiddenEdges.has(next) && !forbiddenNodes.has(graph.from[next]!) &&
          !forbiddenNodes.has(graph.to[next]!));
      if (suffix && prefixCost + suffix.cost <= Number.MAX_SAFE_INTEGER) {
        const edges = prefix.concat(suffix.edgeIndices);
        const key = edges.join(',');
        if (!visitedPaths.has(key)) {
          visitedPaths.add(key);
          candidates.push(routeFromEdges(graph, edges, prefixCost + suffix.cost));
        }
      }
      samePrefix = samePrefix.filter(path => path.edgeIndices[i] === edge);
      forbiddenNodes.add(spur);
      prefix.push(edge);
      prefixCost += weights[edge]!;
      spur = graph.to[edge]!;
    }
    if (candidates.length === 0) break;

    let best = 0;
    for (let i = 1; i < candidates.length; i++) {
      const a = candidates[i]!;
      const b = candidates[best]!;
      if (a.cost < b.cost || (a.cost === b.cost && compareEdgeSequences(graph, a.edgeIndices, b.edgeIndices) < 0)) {
        best = i;
      }
    }
    accepted.push(candidates.splice(best, 1)[0]!);
  }
  return accepted;
}
