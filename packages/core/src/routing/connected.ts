import { toNanoKm, type CsrGraph } from '../graph/index.ts';
import { minutesToTime2 } from './reachable.ts';
import { MinHeap } from './search.ts';
import { compareEdgeSequences, routeFromEdges, type Route } from './shortest.ts';

export interface CoverageLimits {
  /** Maximum continuous gap in km (inclusive, defaults to 100). */
  readonly maxGapKm?: number;
  /** Maximum continuous gap in driving minutes (inclusive, defaults to 120). */
  readonly maxGapMinutes?: number;
  /**
   * Also let `inferred` geo.ts coverage close a gap. Off by default. A route found with it rests on a
   * coverage model, so callers must present it as an estimate. `unknown` never closes a gap.
   */
  readonly trustInferredCoverage?: boolean;
}

interface Label {
  readonly node: number;
  readonly length: number;
  readonly gapLength: number;
  readonly gapTime: number;
  readonly previous: Label | null;
  readonly edge: number;
  readonly hops: number;
  active: boolean;
}

function sequence(label: Label): number[] {
  const result = new Array<number>(label.hops);
  for (let current = label; current.previous !== null; current = current.previous) {
    result[current.hops - 1] = current.edge;
  }
  return result;
}

function orderLabels(graph: CsrGraph, a: Label, b: Label): number {
  return a.length - b.length || a.hops - b.hops || compareEdgeSequences(graph, sequence(a), sequence(b));
}

function hasCoverage(graph: CsrGraph, edge: number, trustInferred: boolean): boolean {
  const evidence = graph.geoOf(edge)?.no_coverage;
  if (evidence) {
    return evidence.value === false &&
      (evidence.status === 'observed' || (trustInferred && evidence.status === 'inferred'));
  }
  return graph.edges[edge]!.no_coverage === false;
}

export function connectedPath(
  graph: CsrGraph,
  source: number,
  target: number,
  { maxGapKm = 100, maxGapMinutes = 120, trustInferredCoverage = false }: CoverageLimits,
): Route | null {
  const limitLength = toNanoKm(maxGapKm);
  const limitTime = minutesToTime2(maxGapMinutes);
  const start: Label = {
    node: source, length: 0, gapLength: 0, gapTime: 0, previous: null, edge: -1, hops: 0, active: true,
  };
  const labels = [start];
  const frontiers = new Map<number, Label[]>([[source, [start]]]);
  const heap = new MinHeap();
  heap.push(0, 0);
  let best: Label | undefined;

  function dominates(a: Label, b: Label): boolean {
    return a.gapLength <= b.gapLength && a.gapTime <= b.gapTime && orderLabels(graph, a, b) <= 0;
  }

  while (heap.size > 0 && (best === undefined || heap.minimum <= best.length)) {
    const label = labels[heap.pop()]!;
    if (!label.active) continue;
    if (label.node === target) {
      if (!best || orderLabels(graph, label, best) < 0) best = label;
      continue;
    }
    const outgoing = graph.out(label.node);
    for (let i = 0; i < outgoing.length; i++) {
      const edge = outgoing[i]!;
      const edgeLength = graph.lengthNkm[edge]!;
      const length = label.length + edgeLength;
      if (length > Number.MAX_SAFE_INTEGER || (best && length > best.length)) continue;
      const covered = hasCoverage(graph, edge, trustInferredCoverage);
      const gapLength = covered ? 0 : label.gapLength + edgeLength;
      const gapTime = covered ? 0 : label.gapTime + graph.time2[edge]!;
      if (gapLength > limitLength || gapTime > limitTime) continue;

      const node = graph.to[edge]!;
      const next: Label = {
        node, length, gapLength, gapTime, previous: label, edge, hops: label.hops + 1, active: true,
      };
      const frontier = frontiers.get(node) ?? [];
      if (frontier.some(previous => dominates(previous, next))) continue;
      const keep: Label[] = [];
      for (const previous of frontier) {
        if (dominates(next, previous)) previous.active = false;
        else keep.push(previous);
      }
      keep.push(next);
      frontiers.set(node, keep);
      heap.push(length, labels.length);
      labels.push(next);
    }
  }
  return best === undefined ? null : routeFromEdges(graph, sequence(best), best.length);
}
