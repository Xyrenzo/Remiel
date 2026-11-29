import {
  type CsrGraph, type GraphEdgeInput, type GraphId, type Surface,
} from '../graph/index.ts';
import { connectedPath, type CoverageLimits } from './connected.ts';
import { shortestByWeight, type Route, type ShortestPathBackend } from './shortest.ts';

export type RoutingMode = 'shortest' | 'fastest' | 'safest' | 'connected' | 'comfort' | 'fuel-efficient';
export type AdditiveMode = Exclude<RoutingMode, 'connected'>;

export interface EdgeWeather {
  readonly rainMm72h?: number | null;
  readonly windGustMps?: number | null;
}

export interface RoutingOptions extends CoverageLimits {
  readonly backend?: ShortestPathBackend;
  readonly has4wd?: boolean;
  readonly weatherForEdge?: (edge: GraphEdgeInput) => EdgeWeather | undefined;
}

const COMFORT_COST: Readonly<Record<Surface, number>> = {
  asphalt: 1000, gravel: 1500, dirt: 2200, offroad: 3800,
};
const FUEL_COST: Readonly<Record<Surface, number>> = {
  asphalt: 1000, gravel: 1100, dirt: 1300, offroad: 1700,
};

function scaleCost(length: number, permille: number): number {
  // Split the quotient so that multiplying by the per-mille factor stays exact.
  const cost = Math.floor(length / 1000) * permille + Math.round((length % 1000) * permille / 1000);
  return Number.isSafeInteger(cost) ? cost : Infinity;
}

function riskLikelihood(
  graph: CsrGraph,
  edge: number,
  flag: 'offroad' | 'no_coverage' | 'open_terrain',
): number {
  const evidence = graph.geoOf(edge)?.[flag];
  if (evidence) {
    if (evidence.value === null || evidence.status === 'unknown') return 0.5;
    const score = evidence.confidence ?? (evidence.status === 'observed' ? 1 : 0.5);
    const confidence = Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 0;
    return 0.5 + (evidence.value ? 0.5 : -0.5) * confidence;
  }
  const value = graph.edges[edge]![flag];
  return value == null ? 0.5 : Number(value);
}

function safetyCost(graph: CsrGraph, edgeIndex: number, options: RoutingOptions): number {
  const edge = graph.edges[edgeIndex]!;
  if (options.has4wd === false && edge.requires_4wd) return Infinity;
  const weather = options.weatherForEdge?.(edge);
  const sor = graph.geoOf(edgeIndex)?.sor;
  if (weather?.rainMm72h != null && weather.rainMm72h > 5 &&
      (edge.sor || (sor?.status !== 'unknown' && sor?.value === true))) {
    return Infinity;
  }
  const windy = weather?.windGustMps != null && weather.windGustMps > 15;
  const penalty = 500 * riskLikelihood(graph, edgeIndex, 'offroad') +
    350 * riskLikelihood(graph, edgeIndex, 'no_coverage') +
    (windy ? 300 * riskLikelihood(graph, edgeIndex, 'open_terrain') : 0);
  return scaleCost(graph.lengthNkm[edgeIndex]!, Math.round(1000 + penalty));
}

export function modeWeights(graph: CsrGraph, mode: AdditiveMode, options: RoutingOptions): ArrayLike<number> {
  switch (mode) {
    case 'shortest':
      return graph.lengthNkm;
    case 'fastest':
      return graph.time2;
    case 'safest':
      return Float64Array.from(graph.lengthNkm, (_, index) => safetyCost(graph, index, options));
    case 'comfort':
    case 'fuel-efficient': {
      const factors = mode === 'comfort' ? COMFORT_COST : FUEL_COST;
      return Float64Array.from(graph.lengthNkm, (length, index) => {
        const surface = graph.edges[index]!.surface ?? 'offroad';
        return scaleCost(length, factors[surface]);
      });
    }
  }
}

export function route(
  graph: CsrGraph,
  from: GraphId,
  to: GraphId,
  mode: RoutingMode,
  options: RoutingOptions = {},
): Route | null {
  const source = graph.nodeIndex(from);
  const target = graph.nodeIndex(to);
  if (source === undefined || target === undefined) return null;
  if (mode === 'connected') return connectedPath(graph, source, target, options);
  return shortestByWeight(graph, source, target, modeWeights(graph, mode, options), options.backend);
}
