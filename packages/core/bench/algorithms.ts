import { NANO_KM_PER_KM, type Coordinate, type CsrGraph } from '../src/graph/index.ts';
import { MinHeap } from '../src/routing/search.ts';

const EARTH_RADIUS_KM = 6371.0088;
const RADIANS_PER_DEGREE = Math.PI / 180;

export function haversineKm(a: Coordinate, b: Coordinate): number {
  const latA = a[1] * RADIANS_PER_DEGREE;
  const latB = b[1] * RADIANS_PER_DEGREE;
  const halfLon = (b[0] - a[0]) * RADIANS_PER_DEGREE / 2;
  const h = Math.sin((latB - latA) / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(halfLon) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

// 0.2 m covers floating-point error even near the antipodal limit of the haversine.
const GEO_ERROR_KM = 0.0002;

/**
 * Use a global scale k with k·greatCircle(u,v) <= length(u,v) on every edge.
 * The triangle inequality then makes k·greatCircle(node,target) a lower bound.
 */
export function admissibleScale(graph: CsrGraph): number {
  let scale = 1;
  for (let edge = 0; edge < graph.edges.length; edge++) {
    const a = graph.nodeCoordinates[graph.from[edge]!];
    const b = graph.nodeCoordinates[graph.to[edge]!];
    if (!a || !b) return 0;
    const distanceKm = haversineKm(a, b);
    if (distanceKm === 0 && a[0] === b[0] && a[1] === b[1]) continue;
    scale = Math.min(scale, graph.lengthNkm[edge]! / ((distanceKm + GEO_ERROR_KM) * NANO_KM_PER_KM));
  }
  return scale;
}

/** Single-target Dijkstra uses the same implementation with a zero heuristic. */
export function pointDistance(graph: CsrGraph, source: number, target: number, scale = 0): number {
  const targetCoordinate = graph.nodeCoordinates[target];
  function estimate(node: number): number {
    const position = graph.nodeCoordinates[node];
    if (scale === 0 || !position || !targetCoordinate || node === target) return 0;
    const distance = Math.max(0, haversineKm(position, targetCoordinate) - GEO_ERROR_KM);
    return Math.floor(scale * distance * NANO_KM_PER_KM);
  }

  const heap = new MinHeap();
  const distances = new Float64Array(graph.nodeIds.length).fill(Infinity);
  const priorities = scale === 0 ? distances : new Float64Array(graph.nodeIds.length).fill(Infinity);
  distances[source] = 0;
  priorities[source] = estimate(source);
  heap.push(priorities[source]!, source);
  while (heap.size > 0) {
    const node = heap.pop();
    if (heap.poppedKey !== priorities[node]) continue;
    const distance = distances[node]!;
    if (node === target) return distance;
    const edges = graph.out(node);
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      const next = graph.to[edge]!;
      const nextDistance = distance + graph.lengthNkm[edge]!;
      if (nextDistance > Number.MAX_SAFE_INTEGER || nextDistance >= distances[next]!) continue;
      const priority = nextDistance + estimate(next);
      distances[next] = nextDistance;
      priorities[next] = priority;
      heap.push(priority, next);
    }
  }
  return Infinity;
}

export function bidirectionalDistance(graph: CsrGraph, source: number, target: number): number {
  if (source === target) return 0;
  const forward = {
    heap: new MinHeap(), distances: new Float64Array(graph.nodeIds.length).fill(Infinity),
    adjacency: graph.out, nextNodes: graph.to,
  };
  const reverse = {
    heap: new MinHeap(), distances: new Float64Array(graph.nodeIds.length).fill(Infinity),
    adjacency: graph.incoming, nextNodes: graph.from,
  };
  forward.distances[source] = 0;
  reverse.distances[target] = 0;
  forward.heap.push(0, source);
  reverse.heap.push(0, target);
  let best = Infinity;
  while (forward.heap.size > 0 && reverse.heap.size > 0 &&
         forward.heap.minimum + reverse.heap.minimum < best) {
    const goForward = forward.heap.minimum <= reverse.heap.minimum;
    const current = goForward ? forward : reverse;
    const other = goForward ? reverse : forward;
    const node = current.heap.pop();
    const distance = current.heap.poppedKey;
    if (distance !== current.distances[node]) continue;
    const edges = current.adjacency(node);
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      const next = current.nextNodes[edge]!;
      const nextDistance = distance + graph.lengthNkm[edge]!;
      if (nextDistance > Number.MAX_SAFE_INTEGER || nextDistance >= current.distances[next]!) continue;
      current.distances[next] = nextDistance;
      current.heap.push(nextDistance, next);
      const joined = nextDistance + other.distances[next]!;
      if (joined <= Number.MAX_SAFE_INTEGER && joined < best) best = joined;
    }
  }
  return best;
}
