import { buildGraph, NANO_KM_PER_KM, type CsrGraph, type GraphId, type RoutingGeoAttributes } from '@remiel/core/graph';
import { routingGeoFromProvenance } from '@remiel/core/routing';
import type { GeoLineString, GeoRoadGraphMembers, GeoSurface } from '@remiel/contracts/geo';
import type { RouteCoverageEdge } from '@remiel/contracts/predict';

/** The canonical road artifact produced by S5a, with compact coverage provenance. */
export interface PredictRoadGraph extends GeoRoadGraphMembers {
  features: readonly {
    geometry: GeoLineString;
    properties: {
      id: string;
      from: string;
      to: string;
      length_km: number;
      surface: GeoSurface | null;
      no_coverage?: boolean;
      provenance_ref: number;
    };
  }[];
}

/** Load the published graph's topology and the coverage layer projected onto its roads. */
export function graphFromGeoRoads(roads: PredictRoadGraph): CsrGraph {
  const geo = new Map<GraphId, RoutingGeoAttributes>();
  const edges = roads.features.map(({ geometry, properties: edge }) => {
    const coverage = roads.provenance_profiles[edge.provenance_ref]?.no_coverage;
    if (coverage) {
      const attributes = routingGeoFromProvenance({
        no_coverage: { ...coverage, value: coverage.status === 'unknown' ? null : edge.no_coverage },
      });
      if (attributes) geo.set(edge.id, attributes);
    }
    return {
      id: edge.id, from: edge.from, to: edge.to, len: edge.length_km, surface: edge.surface,
      geometry, no_coverage: edge.no_coverage,
    };
  });
  return buildGraph(edges, { geo });
}

export const NANO_KM_PER_M = NANO_KM_PER_KM / 1_000;

export function coverageForRoute(graph: CsrGraph, edgeIds: readonly GraphId[]): RouteCoverageEdge[] | null {
  const route: RouteCoverageEdge[] = [];
  for (const id of edgeIds) {
    const edge = graph.edgeIndex(id);
    if (edge === undefined || !Number.isFinite(graph.lengthNkm[edge])) return null;
    const coverage = graph.geoOf(edge)?.no_coverage;
    const geometry = graph.edges[edge]!.geometry?.coordinates;
    route.push({
      length_m: graph.lengthNkm[edge]! / NANO_KM_PER_M,
      ...(coverage && { no_coverage: coverage }), ...(geometry && { geometry }),
    });
  }
  return route;
}
