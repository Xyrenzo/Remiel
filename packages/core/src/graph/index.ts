export const NANO_KM_PER_KM = 1e9;
export const TIME2_PER_MINUTE = 2 * NANO_KM_PER_KM;

export type GraphId = string | number;
export type Coordinate = readonly [longitude: number, latitude: number];
export type Surface = 'asphalt' | 'gravel' | 'dirt' | 'offroad';

export interface GeoEvidence<T> {
  readonly value: T | null;
  readonly status: 'observed' | 'inferred' | 'unknown';
  /** 0–1 evidence confidence. */
  readonly confidence: number | null;
  readonly source: string | null;
  readonly method: string | null;
}

/** Routing projection of the extended geo attributes. */
export interface RoutingGeoAttributes {
  readonly no_coverage?: GeoEvidence<boolean>;
  readonly offroad?: GeoEvidence<boolean>;
  readonly sor?: GeoEvidence<boolean>;
  readonly open_terrain?: GeoEvidence<boolean>;
  readonly surface?: GeoEvidence<Surface>;
}

export interface GraphNodeInput {
  readonly id: GraphId;
  readonly coordinates?: Coordinate | null;
}

/** A normalized directed edge, with length in kilometres. */
export interface GraphEdgeInput {
  readonly id: GraphId;
  readonly from: GraphId;
  readonly to: GraphId;
  readonly len: number;
  readonly surface?: Surface | null;
  readonly offroad?: boolean | null;
  readonly requires_4wd?: boolean | null;
  readonly no_coverage?: boolean | null;
  readonly sor?: boolean | null;
  readonly open_terrain?: boolean | null;
  readonly restricted?: boolean | null;
  readonly geometry?: { readonly type: 'LineString'; readonly coordinates: readonly (readonly number[])[] } | null;
}

export interface GraphOptions {
  readonly nodes?: readonly GraphNodeInput[];
  readonly geo?: ReadonlyMap<GraphId, RoutingGeoAttributes>;
  /**
   * Precomputed ID rank per input edge (a permutation of 0..m-1). A parser that has seen the raw JSON
   * ID kinds supplies it, because canonical string IDs can no longer tell numeric order (ADR-003).
   */
  readonly edgeRank?: ArrayLike<number>;
  /** Exact nano-km per input edge, replacing `len`. `null` keeps the edge but makes it unroutable. */
  readonly lengthNkm?: ArrayLike<number | null>;
}

export interface CsrGraph {
  readonly nodeIds: readonly GraphId[];
  readonly numericNodeIds: boolean;
  readonly edges: readonly GraphEdgeInput[];
  readonly edgeRank: ArrayLike<number>;
  readonly from: ArrayLike<number>;
  readonly to: ArrayLike<number>;
  readonly lengthNkm: ArrayLike<number>;
  /** Infinity denotes an unknown surface and therefore unknown driving time. */
  readonly time2: ArrayLike<number>;
  readonly nodeCoordinates: readonly (Coordinate | null)[];
  nodeIndex(id: GraphId): number | undefined;
  edgeIndex(id: GraphId): number | undefined;
  coordinateOf(id: GraphId): Coordinate | null;
  geoOf(edge: number): RoutingGeoAttributes | undefined;
  /** Outgoing edge indices in ascending ID rank. */
  out(node: number): ArrayLike<number>;
  /** Incoming edge indices in ascending ID rank. */
  incoming(node: number): ArrayLike<number>;
}

const HALF_MINUTES_PER_KM: Readonly<Record<Surface, number>> = {
  asphalt: 2,
  gravel: 3,
  dirt: 4,
  offroad: 8,
};

export function edgeTime2(edge: Pick<GraphEdgeInput, 'id' | 'surface'>, length: number): number {
  const multiplier = edge.surface == null ? undefined : HALF_MINUTES_PER_KM[edge.surface];
  const time = multiplier === undefined || length === Infinity ? Infinity : length * multiplier;
  if (time !== Infinity && !Number.isSafeInteger(time)) {
    throw new RangeError(`Unrepresentable driving time for edge ${edge.id}`);
  }
  return time;
}

export function toNanoKm(km: number): number {
  const fixed = Math.round(km * NANO_KM_PER_KM);
  if (km < 0 || !Number.isSafeInteger(fixed)) {
    throw new RangeError(`Invalid or unrepresentable distance: ${km} km`);
  }
  return fixed || 0;
}

/** Compare IDs as numbers only within an entirely numeric ID domain. */
export function compareGraphIds(a: GraphId, b: GraphId, numeric: boolean): number {
  if (numeric) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  const left = String(a);
  const right = String(b);
  for (let i = 0, j = 0; i < left.length && j < right.length;) {
    const x = left.codePointAt(i)!;
    const y = right.codePointAt(j)!;
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  // String representations can collide in mixed ID domains (e.g. 2 and "2").
  return left.length - right.length || (typeof a === typeof b ? 0 : typeof a === 'number' ? -1 : 1);
}

export function validCoordinate(position: readonly number[] | undefined | null): Coordinate | null {
  const lon = position?.[0];
  const lat = position?.[1];
  if (lon === undefined || lat === undefined || !Number.isFinite(lon) ||
      !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    return null;
  }
  return [lon, lat];
}

export function makeAdjacency(nodeCount: number, endpoints: Int32Array, order: readonly number[]) {
  const offsets = new Int32Array(nodeCount + 1);
  const adjacency = new Int32Array(order.length);
  for (const node of endpoints) offsets[node + 1] = offsets[node + 1]! + 1;
  for (let i = 1; i < offsets.length; i++) offsets[i] = offsets[i]! + offsets[i - 1]!;
  const next = offsets.slice(0, nodeCount);
  for (const edge of order) {
    const node = endpoints[edge]!;
    const position = next[node]!;
    adjacency[position] = edge;
    next[node] = position + 1;
  }
  return (node: number): ArrayLike<number> => {
    if (!Number.isInteger(node) || node < 0 || node >= nodeCount) {
      throw new RangeError(`Invalid node index: ${node}`);
    }
    return adjacency.subarray(offsets[node]!, offsets[node + 1]!);
  };
}

export function orderFromRank(rank: ArrayLike<number>, count: number): number[] {
  const order = new Array<number>(count).fill(-1);
  for (let edge = 0; edge < count; edge++) {
    const position = rank[edge]!;
    if (rank.length !== count || !Number.isInteger(position) || position < 0 || position >= count ||
        order[position] !== -1) {
      throw new RangeError('edgeRank must be a permutation of the edge indices');
    }
    order[position] = edge;
  }
  return order;
}

export function buildGraph(input: readonly GraphEdgeInput[], options: GraphOptions = {}): CsrGraph {
  const edges = input.slice();
  const nodeIndexes = new Map<GraphId, number>();
  const edgeIndexes = new Map<GraphId, number>();
  const nodeIds: GraphId[] = [];
  const nodeCoordinates: (Coordinate | null)[] = [];
  function addNode(id: GraphId): number {
    const existing = nodeIndexes.get(id);
    if (existing !== undefined) return existing;
    const index = nodeIds.length;
    nodeIndexes.set(id, index);
    nodeIds.push(id);
    nodeCoordinates.push(null);
    return index;
  }

  for (const node of options.nodes ?? []) {
    nodeCoordinates[addNode(node.id)] = validCoordinate(node.coordinates);
  }
  const from = new Int32Array(edges.length);
  const to = new Int32Array(edges.length);
  const lengthNkm = new Float64Array(edges.length);
  const time2 = new Float64Array(edges.length);
  const edgeRank = new Int32Array(edges.length);
  const geo = edges.map(edge => options.geo?.get(edge.id));
  for (const [i, edge] of edges.entries()) {
    if (edgeIndexes.has(edge.id)) throw new Error(`Duplicate edge ID: ${edge.id}`);
    edgeIndexes.set(edge.id, i);
    from[i] = addNode(edge.from);
    to[i] = addNode(edge.to);
    const exact = options.lengthNkm?.[i];
    const length = exact === null ? Infinity : exact ?? toNanoKm(edge.len);
    if (length !== Infinity && !(Number.isSafeInteger(length) && length >= 0)) {
      throw new RangeError(`Invalid exact length for edge ${edge.id}: ${length}`);
    }
    lengthNkm[i] = length;
    time2[i] = edgeTime2(edge, length);
  }

  const numeric = edges.every(edge => typeof edge.id === 'number');
  const order = options.edgeRank
    ? orderFromRank(options.edgeRank, edges.length)
    : Array.from(edges.keys()).sort((a, b) => compareGraphIds(edges[a]!.id, edges[b]!.id, numeric));
  for (const [rank, i] of order.entries()) {
    edgeRank[i] = rank;
    const points = edges[i]!.geometry?.coordinates;
    if (!points || points.length < 2) continue;
    nodeCoordinates[from[i]!] ??= validCoordinate(points[0]);
    nodeCoordinates[to[i]!] ??= validCoordinate(points[points.length - 1]);
  }

  return {
    nodeIds,
    numericNodeIds: nodeIds.every(id => typeof id === 'number'),
    edges,
    edgeRank,
    from,
    to,
    lengthNkm,
    time2,
    nodeCoordinates,
    nodeIndex: id => nodeIndexes.get(id),
    edgeIndex: id => edgeIndexes.get(id),
    coordinateOf: id => nodeCoordinates[nodeIndexes.get(id) ?? -1] ?? null,
    geoOf: edge => geo[edge],
    out: makeAdjacency(nodeIds.length, from, order),
    incoming: makeAdjacency(nodeIds.length, to, order),
  };
}
