import { compareGraphIds, type CsrGraph, type GraphId } from '../graph/index.ts';
import { dijkstra, type DistanceQuery } from './search.ts';

export type ShortestPathGraph = Pick<CsrGraph,
  'nodeIds' | 'nodeIndex' | 'edgeRank' | 'from' | 'to' | 'lengthNkm' | 'time2' | 'out' | 'incoming'
> & { readonly edges: readonly { readonly id: GraphId }[] };

export interface Route {
  readonly edgeIndices: readonly number[];
  readonly edgeIds: readonly GraphId[];
  readonly lengthNkm: number;
  readonly time2: number | null;
  /** The selected mode's total objective cost. */
  readonly cost: number;
}

export function routeFromEdges(graph: ShortestPathGraph, edgeIndices: readonly number[], cost: number): Route {
  let lengthNkm = 0;
  let time2 = 0;
  for (const edge of edgeIndices) {
    lengthNkm += graph.lengthNkm[edge]!;
    time2 += graph.time2[edge]!;
  }
  return {
    edgeIndices,
    edgeIds: edgeIndices.map(edge => graph.edges[edge]!.id),
    lengthNkm,
    time2: Number.isSafeInteger(time2) ? time2 : null,
    cost,
  };
}

export interface ShortestPathBackend {
  readonly name: 'dijkstra' | 'bmssp';
  /** One distance per graph node, Infinity outside the reachable domain or bound. */
  distances(query: DistanceQuery): Float64Array;
}

export const dijkstraBackend: ShortestPathBackend = { name: 'dijkstra', distances: query => dijkstra(query) };

export function compareEdgeSequences(graph: CsrGraph, a: readonly number[], b: readonly number[]): number {
  const common = Math.min(a.length, b.length);
  for (let i = 0; i < common; i++) {
    const order = graph.edgeRank[a[i]!]! - graph.edgeRank[b[i]!]!;
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

export function shortestByWeight(
  graph: ShortestPathGraph,
  source: number,
  target: number,
  weights: ArrayLike<number>,
  backend: ShortestPathBackend = dijkstraBackend,
  allows?: (edge: number) => boolean,
): Route | null {
  if (source === target) return routeFromEdges(graph, [], 0);
  const query: DistanceQuery = { graph, source: target, direction: 'reverse', weights };
  const distances = backend === dijkstraBackend
    ? dijkstra(query, node => node === source, undefined, allows)
    : backend.distances(allows === undefined ? query : {
      ...query,
      weights: Float64Array.from(weights, (weight, edge) => allows(edge) ? weight : Infinity),
    });
  if (distances[source] === Infinity) return null;

  const tight = (edge: number, node: number): boolean =>
    distances[node] !== Infinity && (!allows || allows(edge)) &&
    weights[edge]! + distances[graph.to[edge]!]! === distances[node];
  const seen = new Uint8Array(graph.nodeIds.length);
  const path: number[] = [];
  let node = source;
  while (node !== target) {
    seen[node] = 1;
    const edges = graph.out(node);
    let chosen: number | undefined;
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      if (tight(edge, node)) {
        chosen = edge;
        break;
      }
    }
    if (chosen === undefined) throw new Error('Reachable node has no tight outgoing edge');
    node = graph.to[chosen]!;
    if (seen[node]) {
      return routeFromEdges(graph, tightSimplePath(graph, source, target, tight), distances[source]!);
    }
    path.push(chosen);
  }
  return routeFromEdges(graph, path, distances[source]!);
}

/** At a zero-weight cycle, test which tight edges can still extend a simple path. */
function tightSimplePath(
  graph: ShortestPathGraph,
  source: number,
  target: number,
  tight: (edge: number, from: number) => boolean,
): number[] {
  const excluded = new Uint8Array(graph.nodeIds.length);
  const marked = new Int32Array(graph.nodeIds.length);
  let generation = 0;
  const path: number[] = [];
  let node = source;
  while (node !== target) {
    excluded[node] = 1;
    // Mark every vertex that can reach the target without going through the current prefix.
    // The first eligible outgoing edge therefore gives the smallest possible next ID.
    generation++;
    const pending = [target];
    marked[target] = generation;
    while (pending.length > 0) {
      const head = pending.pop()!;
      const edges = graph.incoming(head);
      for (let i = 0; i < edges.length; i++) {
        const edge = edges[i]!;
        const tail = graph.from[edge]!;
        if (excluded[tail] || marked[tail] === generation || !tight(edge, tail)) continue;
        marked[tail] = generation;
        pending.push(tail);
      }
    }
    const edges = graph.out(node);
    let chosen: number | undefined;
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      if (marked[graph.to[edge]!] === generation && tight(edge, node)) {
        chosen = edge;
        break;
      }
    }
    if (chosen === undefined) throw new Error('No simple extension of tight path');
    path.push(chosen);
    node = graph.to[chosen]!;
  }
  return path;
}

/** Competition shortest path. The backend feature flag is outside this entry point. */
export function lexShortest(graph: ShortestPathGraph, from: GraphId, to: GraphId): Route | null {
  const source = graph.nodeIndex(from);
  const target = graph.nodeIndex(to);
  if (source === undefined || target === undefined) return null;
  return shortestByWeight(graph, source, target, graph.lengthNkm);
}

export interface NearestCandidate {
  readonly id: GraphId;
  readonly node: GraphId;
}

export interface NearestResult<T extends NearestCandidate> {
  readonly candidate: T;
  readonly route: Route;
}

/** Select among available destinations by distance, then destination ID (competition §4.8). */
export function nearestOf<T extends NearestCandidate>(
  graph: CsrGraph,
  from: GraphId,
  candidates: readonly T[],
): NearestResult<T> | null {
  const source = graph.nodeIndex(from);
  if (source === undefined) return null;
  const numeric = candidates.every(candidate => typeof candidate.id === 'number');
  const eligible = new Map<number, T>();
  for (const candidate of candidates) {
    const node = graph.nodeIndex(candidate.node);
    if (node === undefined) continue;
    const previous = eligible.get(node);
    if (!previous || compareGraphIds(candidate.id, previous.id, numeric) < 0) eligible.set(node, candidate);
  }
  if (eligible.size === 0) return null;

  let best: T | undefined;
  let bestDistance = Infinity;
  let bestNode = source;
  dijkstra({ graph, source, direction: 'forward', weights: graph.lengthNkm },
    node => eligible.has(node), (node, distance) => {
      const candidate = eligible.get(node);
      if (candidate && (distance < bestDistance ||
          (distance === bestDistance && compareGraphIds(candidate.id, best!.id, numeric) < 0))) {
        best = candidate;
        bestDistance = distance;
        bestNode = node;
      }
    });
  return best === undefined ? null : {
    candidate: best,
    route: shortestByWeight(graph, source, bestNode, graph.lengthNkm)!,
  };
}
