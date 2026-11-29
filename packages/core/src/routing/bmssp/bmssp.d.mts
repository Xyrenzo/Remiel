// Types for bmssp.mjs, a byte-identical copy of research/bmssp/bmssp.mjs (see docs/research/R7_bmssp.md).
export interface BmsspCsr {
  readonly n: number;
  readonly fOff: Int32Array;
  readonly fAdj: Int32Array;
  readonly to: Int32Array;
  /** Non-negative safe integers. */
  readonly w: Float64Array;
}
export interface BmsspContext {
  /** The returned array is reused by the next query. */
  sssp(source: number): Float64Array;
  /** Exact distances below `bound`, Infinity otherwise. The array is reused by the next query. */
  ssspBounded(source: number, bound: number): Float64Array;
}
export function makeBmssp(graph: BmsspCsr): BmsspContext;
