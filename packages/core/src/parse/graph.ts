// Tolerant reader for geo/roads.geojson (ТЗ L144–L145) and the jury graph given via --graph (L154). Owner: CORE (S1).
// Output: RoadGraph — canonical edges + nodes + adjacency sorted by ordinal edge-ID rank (ADR-003).
import type { EdgeFlag, GraphEdge, GraphNode, LonLat, Surface, CoreWarning } from '@remiel/contracts';
import { EDGE_FLAGS, POINT_TYPE_SYNONYMS, SURFACE_SYNONYMS } from '@remiel/contracts';
import { nano, nanoToDecimalString } from '../num/index.ts';
import { type Obj, cmpOrdinal, idString, isObj, normKey, pick, toBool, toJson } from './util.ts';

export interface RoadGraph {
  readonly edges: readonly GraphEdge[];
  readonly edgeById: ReadonlyMap<string, GraphEdge>;
  /** Edge index → exact length in nkm (null = unknown; such edges are not routable). */
  readonly lenNkm: readonly (number | null)[];
  readonly nodes: ReadonlyMap<string, GraphNode>;
  /** node → outgoing edge indices sorted by edge-ID rank. */
  readonly out: ReadonlyMap<string, readonly number[]>;
  /** node → incoming edge indices. */
  readonly inc: ReadonlyMap<string, readonly number[]>;
  /** Edge index → rank in the ordinal (or numeric) ID order. */
  readonly rank: readonly number[];
  /** true if every edge ID was a JSON number → numeric comparison (ADR-003). */
  readonly numericIds: boolean;
  readonly warnings: readonly CoreWarning[];
  /** Short stable fingerprint of the graph (for calc records). */
  readonly fingerprint: string;
  /** Shared evidence profiles from the compact regional GeoJSON. */
  readonly provenanceProfiles?: readonly unknown[];
}

const KE = {
  id: ['id', 'edge_id', 'edgeId', 'eid', 'way_id', 'osm_id'],
  from: ['from', 'u', 'source', 'start', 'from_node', 'start_node', 'a', 'src', 'node_from', 'from_id'],
  to: ['to', 'v', 'target', 'end', 'to_node', 'end_node', 'b', 'dst', 'node_to', 'to_id'],
  len_km: ['length_km', 'len_km', 'km', 'length', 'distance_km', 'dist_km'],
  len_m: ['length_m', 'len_m', 'meters', 'metres', 'distance_m'],
  surface: ['surface', 'coverage_type', 'road_type', 'surface_type', 'type'],
  offroad: ['offroad', 'off_road', 'is_offroad'],
  requires_4wd: ['requires_4wd', '4wd', 'needs_4wd', 'awd_required', 'requires4wd', 'require_4wd', '4wd_required'],
  no_coverage: ['no_coverage', 'nocoverage', 'no_signal', 'no_cell'],
  sor: ['sor', 'is_sor', 'salt_flat', 'solonchak'],
  open_terrain: ['open_terrain', 'open', 'exposed'],
  restricted: ['restricted', 'permit', 'permit_required'],
} as const;

const COVERAGE_KEYS = ['coverage', 'has_coverage', 'signal', 'cell_coverage'] as const;
const KNOWN_KEYS: ReadonlySet<string> = new Set<string>([...Object.values(KE).flat(), ...COVERAGE_KEYS]);
const NORMAL_KEYS = new Map([...KNOWN_KEYS].map(key => [key, normKey(key)]));
// A surrogate pair sorts differently by UTF-16 code units and by Unicode code point.
const SURROGATE = /[\uD800-\uDFFF]/;

/** For JSON objects with the same keys in the same order, the alias choices are identical. */
function edgePropertyKeys(keys: readonly string[]) {
  const present = new Set(keys);
  let normalized: Map<string, string> | undefined;
  function resolve(names: readonly string[]): string | undefined {
    for (const name of names) if (present.has(name)) return name;
    if (!normalized) {
      normalized = new Map();
      for (const key of keys) normalized.set(normKey(key), key);
    }
    for (const name of names) {
      const key = normalized.get(NORMAL_KEYS.get(name)!);
      if (key !== undefined) return key;
    }
    return undefined;
  }

  return {
    id: resolve(KE.id), from: resolve(KE.from), to: resolve(KE.to),
    lenKm: resolve(KE.len_km), lenM: resolve(KE.len_m), surface: resolve(KE.surface),
    flags: EDGE_FLAGS.map(flag => resolve(KE[flag])),
    coverage: resolve(COVERAGE_KEYS),
    extra: keys.filter(key => !KNOWN_KEYS.has(key)).sort(),
  };
}

function valueAt(props: Obj, key: string | undefined): unknown {
  return key === undefined ? undefined : props[key];
}

/** FNV-1a 32-bit hex (deterministic fingerprint, not security). */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

function appendLine(line: unknown[], coordinates: LonLat[], count: number): number {
  for (let i = 0; i < line.length; i++) {
    const p = line[i];
    if (Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number') {
      coordinates[count++] = [p[0], p[1]];
    }
  }
  return count;
}

function lineCoords(g: unknown): LonLat[] | null {
  if (!isObj(g)) return null;
  const c = g['coordinates'];
  if (!Array.isArray(c)) return null;
  const coordinates: LonLat[] = new Array(g['type'] === 'LineString' ? c.length : 0);
  let count = 0;
  if (g['type'] === 'LineString') count = appendLine(c, coordinates, count);
  else if (g['type'] === 'MultiLineString') {
    for (const line of c) if (Array.isArray(line)) count = appendLine(line, coordinates, count);
  }
  coordinates.length = count;
  return count ? coordinates : null;
}

function setEndpoint(nodes: Map<string, GraphNode>, id: string, coordinates: LonLat | undefined): void {
  const node = nodes.get(id);
  if (node === undefined) {
    nodes.set(id, {
      id, coordinates: coordinates ?? null, coord_source: coordinates ? 'edge_geometry' : null,
      type: null, name: null, place_id: null,
    });
  } else if (coordinates && !node.coordinates) {
    node.coordinates = coordinates;
    node.coord_source = 'edge_geometry';
  }
}

export interface GraphParseOptions {
  /** Max warnings kept per code (graphs can be big). */
  maxWarningsPerCode?: number;
}

/** Build a RoadGraph from a decoded GeoJSON (FeatureCollection, Feature[], or {edges: [...]}) object. */
export function parseGraph(doc: unknown, opts: GraphParseOptions = {}): RoadGraph {
  const maxW = opts.maxWarningsPerCode ?? 20;
  const warnings: CoreWarning[] = [];
  const wcount = new Map<string, number>();
  const warn = (code: string, path: string, message: string) => {
    const n = (wcount.get(code) ?? 0) + 1;
    wcount.set(code, n);
    if (n <= maxW) warnings.push({ code, path, message });
  };
  let feats: unknown[] = [];
  if (Array.isArray(doc)) feats = doc;
  else if (isObj(doc)) {
    if (Array.isArray(doc['features'])) feats = doc['features'];
    else if (Array.isArray(doc['edges'])) feats = (doc['edges'] as unknown[]).map((e) => ({ type: 'Feature', geometry: isObj(e) ? e['geometry'] ?? null : null, properties: e }));
    else warn('graph_no_features', '$', 'graph has no features/edges array');
    if (Array.isArray(doc['nodes'])) feats = feats.concat((doc['nodes'] as unknown[]).map((n) => (isObj(n) && n['type'] === 'Feature' ? n : { type: 'Feature', geometry: isObj(n) && Array.isArray(n['coordinates']) ? { type: 'Point', coordinates: n['coordinates'] } : null, properties: n, __node: true })));
  }
  const edges: GraphEdge[] = [];
  const lens: (number | null)[] = [];
  const nodes = new Map<string, GraphNode>();
  const byId = new Map<string, GraphEdge>();
  let allNumeric = true;
  const nodeFeatures: { id: string; f: Obj; props: Obj; i: number }[] = [];
  let previousKeys: readonly string[] = [];
  let keys = edgePropertyKeys(previousKeys);

  feats.forEach((f, i) => {
    const path = `features[${i}]`;
    if (!isObj(f)) { warn('graph_feature_invalid', path, 'not an object'); return; }
    const props: Obj = isObj(f['properties']) ? f['properties'] : {};
    const geom = f['geometry'];
    const isPoint = (isObj(geom) && geom['type'] === 'Point') || f['__node'] === true;
    if (isPoint) {
      const id = idString(pick(props, ['id', 'node', 'node_id', 'name'], undefined).value) ?? idString(f['id']);
      if (id === null) { warn('graph_node_without_id', path, 'Point feature without id ignored'); return; }
      nodeFeatures.push({ id, f, props, i });
      return;
    }
    const propKeys = Object.keys(props);
    if (propKeys.length !== previousKeys.length || propKeys.some((key, index) => key !== previousKeys[index])) {
      previousKeys = propKeys;
      keys = edgePropertyKeys(propKeys);
    }
    const idv = keys.id === undefined ? f['id'] : props[keys.id];
    let id = idString(idv);
    if (typeof idv !== 'number') allNumeric = false;
    if (id === null) { id = `edge-${i}`; allNumeric = false; warn('edge_id_defaulted', path, `edge without id; using "${id}"`); }
    const from = idString(valueAt(props, keys.from));
    const to = idString(valueAt(props, keys.to));
    if (from === null || to === null) { warn('edge_without_endpoints', path, `edge "${id}" without from/to ignored`); return; }
    if (byId.has(id)) { warn('edge_id_duplicate', path, `duplicate edge id "${id}"; first kept`); return; }
    // length
    let lenN: number | null = null;
    if (keys.lenKm !== undefined) { lenN = nano(props[keys.lenKm]); }
    else {
      const m = nano(valueAt(props, keys.lenM));
      if (m !== null) lenN = Math.round(m / 1000);
    }
    if (lenN !== null && lenN < 0) { warn('edge_length_negative', path, `edge "${id}" negative length; not routable`); lenN = null; }
    if (lenN === null) warn('edge_length_unknown', path, `edge "${id}" has no valid length; not routable`);
    // surface
    const sr = valueAt(props, keys.surface);
    let surface: Surface | null = null;
    if (typeof sr === 'string') surface = SURFACE_SYNONYMS[sr.trim().toLowerCase()] ?? SURFACE_SYNONYMS[normKey(sr)] ?? null;
    if (surface === null) warn('edge_surface_unknown', path, `edge "${id}" surface ${JSON.stringify(sr ?? null)} unknown`);
    // flags
    const defaulted: EdgeFlag[] = [];
    const flagVals = {} as Record<EdgeFlag, boolean>;
    for (let j = 0; j < EDGE_FLAGS.length; j++) {
      const fl = EDGE_FLAGS[j]!;
      const key = keys.flags[j];
      const value = valueAt(props, key);
      let b = toBool(value);
      if (b === undefined && fl === 'no_coverage') {
        const coverage = toBool(valueAt(props, keys.coverage));
        if (coverage !== undefined) b = !coverage;
      }
      if (b === undefined) {
        b = false;
        defaulted.push(fl);
        if (key !== undefined) warn('edge_flag_unparsed', `${path}.properties.${fl}`, `edge "${id}" flag ${fl}=${JSON.stringify(value)} unparsed → false`);
      }
      flagVals[fl] = b;
    }
    if (defaulted.length) warn('edge_flag_defaulted', path, `edge "${id}" missing flags [${defaulted.join(',')}] → false (DEF-07)`);
    const extra: Record<string, ReturnType<typeof toJson>> = {};
    for (const key of keys.extra) extra[key] = toJson(props[key]);
    const geometry = lineCoords(geom);
    const e: GraphEdge = {
      id, from, to, length_km: lenN === null ? null : nanoToDecimalString(lenN), surface,
      offroad: flagVals.offroad, requires_4wd: flagVals.requires_4wd, no_coverage: flagVals.no_coverage,
      sor: flagVals.sor, open_terrain: flagVals.open_terrain, restricted: flagVals.restricted,
      defaulted_flags: defaulted, geometry, extra,
    };
    edges.push(e);
    lens.push(lenN);
    byId.set(id, e);
    setEndpoint(nodes, from, geometry?.[0]);
    setEndpoint(nodes, to, geometry?.[geometry.length - 1]);
  });
  for (const { id, f, props } of nodeFeatures) {
    const g = f['geometry'];
    let n = nodes.get(id);
    if (!n) { n = { id, coordinates: null, coord_source: null, type: null, name: null, place_id: null }; nodes.set(id, n); }
    if (isObj(g) && Array.isArray(g['coordinates']) && typeof g['coordinates'][0] === 'number' && typeof g['coordinates'][1] === 'number') {
      n.coordinates = [g['coordinates'][0] as number, g['coordinates'][1] as number];
      n.coord_source = 'node_feature';
    }
    const t = pick(props, ['type', 'kind', 'category', 'place'], undefined).value;
    if (typeof t === 'string') n.type = POINT_TYPE_SYNONYMS[t.trim().toLowerCase()] ?? null;
    const nm = props['name']; if (typeof nm === 'string') n.name = nm;
    const pl = idString(props['place_id'] ?? props['kb_id']); if (pl !== null) n.place_id = pl;
  }
  // ranks
  const numeric = allNumeric && edges.length > 0;
  const needsCodePointOrder = !numeric && edges.some(edge => SURROGATE.test(edge.id));
  const compare = (i: number, j: number): number => {
    const a = edges[i]!.id, b = edges[j]!.id;
    if (numeric) return Number(a) - Number(b) || cmpOrdinal(a, b);
    return needsCodePointOrder ? cmpOrdinal(a, b) : a < b ? -1 : a > b ? 1 : 0;
  };
  function adjacency(endpoint: 'from' | 'to'): ReadonlyMap<string, readonly number[]> {
    const map = new Map<string, number[]>();
    edges.forEach((edge, i) => {
      const id = edge[endpoint];
      const indexes = map.get(id);
      if (indexes) indexes.push(i);
      else map.set(id, [i]);
    });
    for (const indexes of map.values()) if (indexes.length > 1) indexes.sort(compare);
    return map;
  }
  for (const [code, n] of [...wcount.entries()].sort()) if (n > maxW) warnings.push({ code, path: '$', message: `${n - maxW} more "${code}" warnings suppressed` });
  const profiles = isObj(doc) && Array.isArray(doc.provenance_profiles) ? doc.provenance_profiles as unknown[] : undefined;
  let fingerprint: string | undefined;
  let rank: number[] | undefined;
  let out: RoadGraph['out'] | undefined;
  let inc: RoadGraph['inc'] | undefined;
  return {
    edges, edgeById: byId, lenNkm: lens, nodes,
    get out() { return out ??= adjacency('from'); },
    get inc() { return inc ??= adjacency('to'); },
    get rank() {
      if (rank === undefined) {
        rank = new Array<number>(edges.length);
        edges.map((_, edge) => edge).sort(compare).forEach((edge, position) => { rank![edge] = position; });
      }
      return rank;
    },
    numericIds: numeric, warnings,
    get fingerprint() {
      return fingerprint ??= fnv1a(edges.map((e, i) => `${e.id}|${e.from}|${e.to}|${lens[i]}|${e.surface}|${EDGE_FLAGS.map((f) => (e[f] ? 1 : 0)).join('')}`).join('\n'));
    },
    ...(profiles && { provenanceProfiles: profiles }),
  };
}
