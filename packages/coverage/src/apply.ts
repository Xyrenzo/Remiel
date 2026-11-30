// App-side override of the modelled `no_coverage` flag with device observations.
// The competition CLI never imports this package: its graph input stays as published.
import type { GraphEdge, JsonValue } from '@remiel/contracts';
import { parse } from '@remiel/core';
import type { ObservedEdge, ObservedLayer } from './observed.ts';

export const OBSERVED_SOURCE = 'Signal log recorded on this device';

type Obj = { [key: string]: JsonValue };
const asObject = (value: unknown): Obj | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Obj : undefined;

function overrideEdge(graph: parse.RoadGraph, edge: GraphEdge, seen: ObservedEdge): GraphEdge {
  const { provenance_ref: ref, provenance: inline, ...extra } = edge.extra;
  const shared = typeof ref === 'number' ? asObject(graph.provenanceProfiles?.[ref]) : undefined;
  const base = asObject(inline) ?? shared;
  // Evidence that could not be read stays unknown for every other attribute.
  const unreadable: Obj = base || (ref === undefined && inline === undefined) ? {} : Object.fromEntries(
    ['offroad', 'surface', 'requires_4wd', 'sor', 'restricted', 'open_terrain'].map(key => [key, { status: 'unknown' }]));
  const { coverage: _modelled, ...kept } = base ?? unreadable;
  const noCoverage = seen.state === 'no_signal';
  return {
    ...edge,
    no_coverage: noCoverage,
    defaulted_flags: edge.defaulted_flags.filter(flag => flag !== 'no_coverage'),
    extra: {
      ...extra,
      provenance: {
        ...kept,
        no_coverage: {
          value: noCoverage, status: 'observed', confidence: 'medium', source: OBSERVED_SOURCE,
          method: 'signal samples spanning at least half of the edge',
          last_seen_at: new Date(seen.lastSeenAt).toISOString(), sample_count: seen.count,
        },
      },
    },
  };
}

/**
 * Return a graph in which edges with a decided observation carry it as observed `no_coverage`.
 * The input graph is not modified. With nothing to override, the same object is returned.
 */
export function applyObservedLayer(graph: parse.RoadGraph, layer: ObservedLayer): parse.RoadGraph {
  const decided = new Map(layer.edges.filter(edge => edge.state !== 'unknown' && graph.edgeById.has(edge.edgeId))
    .map(edge => [edge.edgeId, edge]));
  if (!decided.size) return graph;
  const edgeById = new Map(graph.edgeById);
  const changed: string[] = [];
  const edges = graph.edges.map(edge => {
    const seen = decided.get(edge.id);
    if (!seen) return edge;
    const next = overrideEdge(graph, edge, seen);
    edgeById.set(edge.id, next);
    changed.push(`${edge.id}=${next.no_coverage ? 1 : 0}`);
    return next;
  });
  // Topology is unchanged, so adjacency and ranks are shared with the input graph.
  return {
    edges, edgeById, lenNkm: graph.lenNkm, nodes: graph.nodes,
    get out() { return graph.out; },
    get inc() { return graph.inc; },
    get rank() { return graph.rank; },
    numericIds: graph.numericIds, warnings: graph.warnings,
    get fingerprint() { return `${graph.fingerprint}-obs-${parse.fnv1a(changed.join(';'))}`; },
    ...(graph.provenanceProfiles && { provenanceProfiles: graph.provenanceProfiles }),
  };
}
