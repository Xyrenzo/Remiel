// Adapter from the published contracts to CSR: competition.ts `GraphEdge` (parsed by @remiel/core/parse)
// plus the optional geo.ts provenance that DATA-GEO stores in the edge properties.
import type { GeoConfidence } from '@remiel/contracts/geo';
import type { GraphEdge } from '@remiel/contracts';
import type { RoadGraph } from '../parse/graph.ts';
import { edgeProvenance, provenanceStatus } from '../parse/provenance.ts';
import type { ShortestPathGraph } from '../routing/shortest.ts';
import {
  edgeTime2, makeAdjacency, orderFromRank, validCoordinate, type CsrGraph, type GeoEvidence, type GraphEdgeInput, type GraphId,
  type RoutingGeoAttributes, type Surface,
} from './index.ts';

/** Heuristic numeric weight of the contract's confidence labels, used by the Safest mode only. */
export const GEO_CONFIDENCE_SCORE: Readonly<Record<GeoConfidence, number>> = {
  high: 0.9, medium: 0.6, low: 0.3,
};

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const UNKNOWN: GeoEvidence<never> = {
  value: null, status: 'unknown', confidence: null, source: null, method: null,
};

/** A present but malformed record reads as unknown: it must never look like confirmed data. */
function evidence<T>(raw: unknown, accepts: (value: unknown) => value is T, projected?: unknown): GeoEvidence<T> | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw)) return UNKNOWN;
  const { status, confidence, source, method } = raw;
  const value = Object.hasOwn(raw, 'value') ? raw.value : projected;
  if ((status !== 'observed' && status !== 'inferred') || !accepts(value)) return UNKNOWN;
  // A record without a recognised label gets no certainty at all.
  const score = typeof confidence === 'string' && Object.hasOwn(GEO_CONFIDENCE_SCORE, confidence)
    ? GEO_CONFIDENCE_SCORE[confidence as GeoConfidence]
    : 0;
  return {
    value, status, confidence: score,
    source: typeof source === 'string' ? source : null,
    method: typeof method === 'string' ? method : null,
  };
}

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isSurface = (value: unknown): value is Surface =>
  value === 'asphalt' || value === 'gravel' || value === 'dirt' || value === 'offroad';

/** Project geo.ts `GeoEdgeProvenance` (as parsed JSON) onto the attributes routing uses. */
export function routingGeoFromProvenance(provenance: unknown, edge?: GraphEdge): RoutingGeoAttributes | undefined {
  if (!isObj(provenance)) return undefined;
  const entries = Object.entries({
    no_coverage: evidence(provenance['no_coverage'], isBoolean, edge?.no_coverage),
    offroad: evidence(provenance['offroad'], isBoolean, edge?.offroad),
    sor: evidence(provenance['sor'], isBoolean, edge?.sor),
    open_terrain: evidence(provenance['open_terrain'], isBoolean, edge?.open_terrain),
    surface: evidence(provenance['surface'], isSurface, edge?.surface),
  }).filter(([, value]) => value !== undefined);
  return entries.length === 0 ? undefined : Object.fromEntries(entries) as RoutingGeoAttributes;
}

const cache = new WeakMap<RoadGraph, CsrGraph>();
const pathCache = new WeakMap<RoadGraph, ShortestPathGraph & { readonly edgeOrder: readonly number[] }>();

/** Build the shared routing topology from the parsed edges and exact lengths. */
export function roadPathGraph(road: RoadGraph) {
  const cached = pathCache.get(road);
  if (cached) return cached;
  const nodeIds = [...road.nodes.keys()];
  const nodeIndexes = new Map<string, number>();
  for (let i = 0; i < nodeIds.length; i++) nodeIndexes.set(nodeIds[i]!, i);
  const { edges } = road;
  const from = new Int32Array(edges.length);
  const to = new Int32Array(edges.length);
  const lengthNkm = new Float64Array(edges.length);
  const time2 = new Float64Array(edges.length);
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i]!;
    from[i] = nodeIndexes.get(edge.from)!;
    to[i] = nodeIndexes.get(edge.to)!;
    const length = road.lenNkm[i] ?? Infinity;
    if (length !== Infinity && !(Number.isSafeInteger(length) && length >= 0)) {
      throw new RangeError(`Invalid exact length for edge ${edge.id}: ${length}`);
    }
    lengthNkm[i] = length;
    time2[i] = edgeTime2(edge, length);
  }

  const edgeRank = road.rank;
  const edgeOrder = orderFromRank(edgeRank, edges.length);
  const graph: ShortestPathGraph & { readonly edgeOrder: readonly number[] } = {
    nodeIds, edges, from, to, lengthNkm, time2, edgeRank, edgeOrder,
    nodeIndex: id => typeof id === 'string' ? nodeIndexes.get(id) : undefined,
    out: makeAdjacency(nodeIds.length, from, edgeOrder),
    incoming: makeAdjacency(nodeIds.length, to, edgeOrder),
  };
  pathCache.set(road, graph);
  return graph;
}

/**
 * CSR view of a parsed competition graph. Edge index i is `road.edges[i]`; ID order is the parser's
 * `road.rank`; lengths are its exact nano-km. A flag the parser defaulted to false (DEF-07) becomes
 * `null` here, so extended modes treat it as unknown. The result is cached per RoadGraph object.
 */
export function fromRoadGraph(road: RoadGraph): CsrGraph {
  const cached = cache.get(road);
  if (cached) return cached;
  const { edgeOrder, ...base } = roadPathGraph(road);
  const geo: (RoutingGeoAttributes | undefined)[] = [];
  const edgeIndexes = new Map<GraphId, number>();
  const projections = new WeakMap<object, Map<string, RoutingGeoAttributes>>();
  const edges = road.edges.map((edge, i): GraphEdgeInput => {
    edgeIndexes.set(edge.id, i);
    const provenance = edgeProvenance(road, edge);
    if (provenance) {
      // Compact profiles are shared, but their projected values still come from each edge.
      const key = `${edge.surface}|${+edge.offroad}${+edge.no_coverage}${+edge.sor}${+edge.open_terrain}`;
      let byValue = projections.get(provenance);
      if (!byValue) {
        byValue = new Map();
        projections.set(provenance, byValue);
      }
      const attributes = byValue.get(key) ?? routingGeoFromProvenance(provenance, edge);
      if (attributes) {
        byValue.set(key, attributes);
        geo[i] = attributes;
      }
    }
    const flag = (name: (typeof edge.defaulted_flags)[number]): boolean | null =>
      edge.defaulted_flags.includes(name) || provenanceStatus(provenance, name) === 'unknown' ? null : edge[name];
    const nkm = road.lenNkm[i];
    return {
      id: edge.id, from: edge.from, to: edge.to,
      len: nkm == null ? Infinity : nkm / 1e9,
      surface: edge.surface,
      offroad: flag('offroad'),
      requires_4wd: flag('requires_4wd'),
      no_coverage: flag('no_coverage'),
      sor: flag('sor'),
      open_terrain: flag('open_terrain'),
      restricted: flag('restricted'),
      geometry: edge.geometry === null ? null : { type: 'LineString', coordinates: edge.geometry },
    };
  });
  const nodeCoordinates = base.nodeIds.map(id => validCoordinate(road.nodes.get(String(id))?.coordinates));
  // Match buildGraph's fallback for missing or invalid coordinates, in edge-ID order.
  for (const edge of edgeOrder) {
    const points = edges[edge]!.geometry?.coordinates;
    if (!points || points.length < 2) continue;
    nodeCoordinates[base.from[edge]!] ??= validCoordinate(points[0]);
    nodeCoordinates[base.to[edge]!] ??= validCoordinate(points[points.length - 1]);
  }
  const graph: CsrGraph = {
    ...base, edges, numericNodeIds: base.nodeIds.length === 0, nodeCoordinates,
    edgeIndex: id => edgeIndexes.get(id),
    coordinateOf: id => nodeCoordinates[base.nodeIndex(id) ?? -1] ?? null,
    geoOf: edge => geo[edge],
  };
  cache.set(road, graph);
  return graph;
}
