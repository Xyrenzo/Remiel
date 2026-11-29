import type { DistanceQuery } from '../search.ts';
import { makeBmssp, type BmsspCsr } from './bmssp.mjs';

/** The research CSR for one query: reversed if asked, with disabled (Infinity) edges left out. */
function toCsr({ graph, direction, weights }: DistanceQuery): BmsspCsr {
  const n = graph.nodeIds.length;
  const tails = direction === 'reverse' ? graph.to : graph.from;
  const heads = direction === 'reverse' ? graph.from : graph.to;
  const fOff = new Int32Array(n + 1);
  let m = 0;
  for (let edge = 0; edge < graph.edges.length; edge++) {
    const weight = weights[edge]!;
    if (weight === Infinity) continue;
    if (!(weight >= 0 && Number.isSafeInteger(weight))) {
      throw new RangeError(`BMSSP needs non-negative integer weights, got ${weight}`);
    }
    const slot = tails[edge]! + 1;
    fOff[slot] = fOff[slot]! + 1;
    m++;
  }
  for (let i = 0; i < n; i++) fOff[i + 1] = fOff[i + 1]! + fOff[i]!;
  const next = fOff.slice(0, n);
  const to = new Int32Array(m);
  const w = new Float64Array(m);
  const fAdj = new Int32Array(m);
  for (let edge = 0; edge < graph.edges.length; edge++) {
    const weight = weights[edge]!;
    if (weight === Infinity) continue;
    const tail = tails[edge]!;
    const position = next[tail]!;
    next[tail] = position + 1;
    to[position] = heads[edge]!;
    w[position] = weight;
    fAdj[position] = position;
  }
  return { n, fOff, fAdj, to, w };
}

/**
 * Experimental BMSSP distances with the semantics of `dijkstra(query)`: inclusive `maxDistance`,
 * `initialDistance` offset, Infinity outside. The CSR is rebuilt for every query.
 */
export function bmsspDistances(query: DistanceQuery): Float64Array {
  const { graph, source, maxDistance = Infinity, initialDistance = 0 } = query;
  if (initialDistance > maxDistance) return new Float64Array(graph.nodeIds.length).fill(Infinity);
  const limit = Math.min(maxDistance, Number.MAX_SAFE_INTEGER) - initialDistance;
  const context = makeBmssp(toCsr(query));
  // The research bound is exclusive; weights are integers, so floor(limit) + 1 includes the limit.
  const raw = maxDistance === Infinity
    ? context.sssp(source)
    : context.ssspBounded(source, Math.floor(limit) + 1);
  return Float64Array.from(raw, distance => (distance <= limit ? distance + initialDistance : Infinity));
}
