import { buildGraph, type CsrGraph, type GraphEdgeInput, type RoutingGeoAttributes } from '../graph/index.ts';
import { fromRoadGraph } from '../graph/road.ts';
import type { RoadGraph } from '../parse/graph.ts';
import { kAlternatives, type AlternativeOptions } from './alternatives.ts';
import { route, type RoutingMode, type RoutingOptions } from './modes.ts';
import { routeFromEdges, type Route } from './shortest.ts';
import { compileTurns, type TurnCounts } from './turns.ts';

export interface NavigationConfig {
  readonly applyTurnRestrictions?: boolean;
  /** Decoded OSM turn sidecar for these roads. */
  readonly turnRestrictions?: unknown;
}

interface NavigationQuery {
  readonly graph: CsrGraph;
  readonly source: string | number;
  readonly target: string | number;
}

interface NavigationRouter {
  readonly turns: TurnCounts;
  route(from: string, to: string, mode: RoutingMode, options?: RoutingOptions, approach?: readonly number[]): Route | null;
  alternatives(from: string, to: string, count: number, options?: AlternativeOptions, approach?: readonly number[]): readonly Route[];
}

/** A navigation-only router. Competition entry points continue to use the original CSR. */
export function createNavigationRouter(road: RoadGraph, config: NavigationConfig = {}): NavigationRouter {
  const base = fromRoadGraph(road);
  const compiled = config.applyTurnRestrictions && config.turnRestrictions !== undefined
    ? compileTurns(road, config.turnRestrictions)
    : null;
  const turns = compiled?.counts ?? { applied: 0, unmapped: 0, unsupported: 0 };
  if (!compiled || turns.applied === 0) return {
    turns,
    route: (from, to, mode, options) => route(base, from, to, mode, options),
    alternatives: (from, to, count, options) => kAlternatives(base, from, to, count, options),
  };
  const { states: turnStates, advance } = compiled;

  // One extra vertex per active restriction prefix. Ordinary roads retain a single vertex per
  // junction. Edges in the expanded graph map back to the same physical edges and costs.
  const firstState = base.nodeIds.length - 1;
  const variants = new Map<number, number[]>();
  turnStates.forEach((state, id) => {
    if (state.node === null) return;
    const node = base.nodeIndex(state.node)!;
    const list = variants.get(node) ?? [node];
    list.push(firstState + id);
    variants.set(node, list);
  });
  const edges: GraphEdgeInput[] = [];
  const lengths: (number | null)[] = [];
  const original: number[] = [];
  const geo = new Map<number, RoutingGeoAttributes>();
  const bridge = new Map<number, number>();
  const terminal = new Map<number, number>();
  const nodeCount = firstState + turnStates.length;
  const nodes = Array.from({ length: nodeCount + variants.size }, (_, id) => ({ id }));

  function addRoads(node: number, physical: number, state: number): void {
    const outgoing = base.out(physical);
    for (let i = 0; i < outgoing.length; i++) {
      const edge = outgoing[i]!;
      const next = advance(state, edge);
      if (next === null) continue;
      const id = edges.length;
      edges.push({ ...base.edges[edge]!, id, from: node, to: next === 0 ? base.to[edge]! : firstState + next });
      lengths.push(Number.isFinite(base.lengthNkm[edge]!) ? base.lengthNkm[edge]! : null);
      original.push(edge);
      const attributes = base.geoOf(edge);
      if (attributes) geo.set(id, attributes);
    }
  }

  for (let node = 0; node < base.nodeIds.length; node++) addRoads(node, node, 0);
  for (const [physical, states] of variants) {
    const end = nodeCount + terminal.size;
    terminal.set(physical, end);
    for (const node of states) {
      if (node !== physical) addRoads(node, physical, node - firstState);
      // Arriving at the destination is legal in any approach state. The bridge exists only to
      // combine them into a common target for the existing single-target algorithms.
      const id = edges.length;
      edges.push({ id, from: node, to: end, len: 0, surface: 'asphalt', no_coverage: false });
      original.push(-1);
      lengths.push(0);
      bridge.set(node, id);
    }
  }
  const edgeRank = new Int32Array(edges.length);
  const rank = (edge: number) => base.edgeRank[original[edge]!] ?? -1;
  [...edges.keys()].sort((a, b) => rank(a) - rank(b)).forEach((edge, i) => { edgeRank[edge] = i; });
  const expanded = buildGraph(edges, { nodes, edgeRank, lengthNkm: lengths, geo });

  function query(from: string, to: string, approach: readonly number[] = []): NavigationQuery | null {
    const start = base.nodeIndex(from);
    const end = base.nodeIndex(to);
    if (start === undefined || end === undefined) return null;
    if (start === end) return { graph: expanded, source: start, target: start };
    let state = 0;
    if (base.to[approach.at(-1) ?? -1] === start) {
      for (const edge of approach) state = advance(state, edge) ?? 0;
    }
    const source = state === 0 ? start : firstState + state;
    const target = terminal.get(end);
    if (target === undefined) return { graph: expanded, source, target: end };

    // Once the route reaches the destination, it can only terminate. Yen spur searches must
    // also respect this, including when their current destination bridge is excluded.
    const arrivals = new Set(variants.get(end));
    const graph: CsrGraph = {
      ...expanded,
      out: node => arrivals.has(node) ? [bridge.get(node)!] : expanded.out(node),
      incoming: node => node === target ? expanded.incoming(node) :
        Array.from(expanded.incoming(node)).filter(edge => !arrivals.has(expanded.from[edge]!)),
    };
    return { graph, source, target };
  }

  function withWeather<T extends RoutingOptions>(options: T): T {
    const weather = options.weatherForEdge;
    return weather ? { ...options, weatherForEdge: (edge: GraphEdgeInput) => {
      const index = original[Number(edge.id)]!;
      return index < 0 ? undefined : weather(base.edges[index]!);
    } } : options;
  }

  function toOriginal(result: Route): Route {
    return routeFromEdges(base, result.edgeIndices.map(edge => original[edge]!).filter(edge => edge >= 0), result.cost);
  }

  return {
    turns,
    route(from, to, mode, options = {}, approach) {
      const q = query(from, to, approach);
      if (!q) return null;
      const result = route(q.graph, q.source, q.target, mode, withWeather(options));
      return result && toOriginal(result);
    },
    alternatives(from, to, count, options = {}, approach) {
      const q = query(from, to, approach);
      return q ? kAlternatives(q.graph, q.source, q.target, count, withWeather(options)).map(toOriginal) : [];
    },
  };
}
