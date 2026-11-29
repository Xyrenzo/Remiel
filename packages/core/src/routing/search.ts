import type { CsrGraph } from '../graph/index.ts';

/** Binary min-heap. Keys and integer handles are stored separately to avoid allocating on push. */
export class MinHeap {
  private keys = new Float64Array(64);
  private handles = new Int32Array(64);
  size = 0;
  poppedKey = Infinity;

  get minimum(): number {
    return this.size === 0 ? Infinity : this.keys[0]!;
  }

  push(key: number, handle: number): void {
    if (this.size === this.keys.length) {
      const keys = new Float64Array(this.size * 2);
      const handles = new Int32Array(this.size * 2);
      keys.set(this.keys);
      handles.set(this.handles);
      this.keys = keys;
      this.handles = handles;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (this.keys[parent]! <= key) break;
      this.keys[i] = this.keys[parent]!;
      this.handles[i] = this.handles[parent]!;
      i = parent;
    }
    this.keys[i] = key;
    this.handles[i] = handle;
  }

  pop(): number {
    const result = this.handles[0]!;
    this.poppedKey = this.keys[0]!;
    const end = --this.size;
    const key = this.keys[end]!;
    const handle = this.handles[end]!;
    let i = 0;
    for (let child = 1; child < end; child = 2 * i + 1) {
      if (child + 1 < end && this.keys[child + 1]! < this.keys[child]!) child++;
      if (key <= this.keys[child]!) break;
      this.keys[i] = this.keys[child]!;
      this.handles[i] = this.handles[child]!;
      i = child;
    }
    this.keys[i] = key;
    this.handles[i] = handle;
    return result;
  }
}

export interface DistanceQuery {
  readonly graph: Pick<CsrGraph, 'nodeIds' | 'from' | 'to' | 'out' | 'incoming'> & {
    readonly edges: readonly unknown[];
  };
  readonly source: number;
  readonly direction: 'forward' | 'reverse';
  /** Edge-indexed, non-negative fixed-point weights. Infinity disables an edge. */
  readonly weights: ArrayLike<number>;
  /** Include all nodes at this distance, including those via zero-cost edges. */
  readonly maxDistance?: number;
  readonly initialDistance?: number;
}

export function dijkstra(
  { graph, source, direction, weights, maxDistance = Infinity, initialDistance = 0 }: DistanceQuery,
  stopAt?: (node: number) => boolean,
  onSettled?: (node: number, distance: number) => void,
  allows?: (edge: number) => boolean,
): Float64Array {
  const distances = new Float64Array(graph.nodeIds.length).fill(Infinity);
  if (initialDistance > maxDistance) return distances;
  const heap = new MinHeap();
  const adjacency = direction === 'reverse' ? graph.incoming : graph.out;
  const nextNodes = direction === 'reverse' ? graph.from : graph.to;
  distances[source] = initialDistance;
  heap.push(initialDistance, source);
  let bound = Math.min(maxDistance, Number.MAX_SAFE_INTEGER);
  while (heap.minimum <= bound && heap.size > 0) {
    const node = heap.pop();
    const distance = heap.poppedKey;
    if (distances[node] !== distance) continue;
    if (stopAt?.(node)) bound = distance;
    onSettled?.(node, distance);
    const edges = adjacency(node);
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      if (allows && !allows(edge)) continue;
      const target = nextNodes[edge]!;
      const candidate = distance + weights[edge]!;
      if (candidate <= bound && candidate < distances[target]!) {
        distances[target] = candidate;
        heap.push(candidate, target);
      }
    }
  }
  return distances;
}
