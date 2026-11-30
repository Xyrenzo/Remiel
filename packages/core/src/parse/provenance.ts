import type { GraphEdge } from '@remiel/contracts';
import type { RoadGraph } from './graph.ts';
import { isObj } from './util.ts';

export type EvidenceStatus = 'observed' | 'inferred' | 'unknown';
export type RoadProvenance = Readonly<Record<string, unknown>>;

const unresolved = Object.fromEntries(
  ['offroad', 'surface', 'no_coverage', 'requires_4wd', 'sor', 'restricted', 'open_terrain']
    .map(key => [key, { status: 'unknown' }]),
);

/** Read expanded evidence or resolve an edge's shared compact profile without copying it. */
export function edgeProvenance(graph: RoadGraph, edge: GraphEdge): RoadProvenance | undefined {
  if (isObj(edge.extra.provenance)) return edge.extra.provenance;
  const ref = edge.extra.provenance_ref;
  if (ref === undefined && !Object.hasOwn(edge.extra, 'provenance')) return undefined;
  const profile = typeof ref === 'number' && Number.isInteger(ref) ? graph.provenanceProfiles?.[ref] : null;
  return isObj(profile) ? profile : unresolved;
}

export function provenanceStatus(provenance: RoadProvenance | undefined, key: string): EvidenceStatus | undefined {
  if (!provenance || !Object.hasOwn(provenance, key)) return undefined;
  const record = provenance[key];
  const status = isObj(record) ? record.status : undefined;
  return status === 'observed' || status === 'inferred' ? status : 'unknown';
}

export function provenanceSource(provenance: RoadProvenance | undefined, key: string): string | undefined {
  const record = provenance?.[key];
  return isObj(record) && typeof record.source === 'string' && record.source.trim() ? record.source : undefined;
}
