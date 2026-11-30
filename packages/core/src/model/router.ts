// Router port used by the TripEvaluation builder. Owner: CORE (S1).
//
// ⚠ TEMPORARY FALLBACK ROUTER (CORE). The real competition router is GRAPH's (packages/core/src/routing,
// stream S2, ADR-003). Until GRAPH publishes, `fallbackLexShortest` implements the same contract:
// shortest by exact nano-km over directed edges; ties → lexicographically smallest edge-ID sequence
// (ordinal / numeric rank, DEF-02); simple paths (R3 §1b). Algorithm = R3 §1b: reverse Dijkstra from t with
// early stop at s, then greedy over tight edges in rank order; DFS fallback if a zero-length cycle is hit.
// The CLI selects GRAPH's implementation through `RouterPort` once it is merged (see apps/cli/src/wire.ts).

import type { RoadGraph } from '../parse/graph.ts';

export type RouteResult =
  | { readonly ok: true; readonly edges: readonly number[]; readonly length_nkm: number }
  | { readonly ok: false; readonly reason: 'unknown_node' | 'unreachable'; readonly node?: string };

export interface RouterPort {
  readonly name: string;
  /** Edge indices into graph.edges. Navigation may use the contiguous approach to this waypoint. */
  lexShortest(g: RoadGraph, s: string, t: string, approach?: readonly number[]): RouteResult;
}

class MinHeap {
  private k: number[] = [];
  private v: string[] = [];
  get size() { return this.k.length; }
  push(key: number, val: string) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!; v[i] = v[p]!; i = p;
    }
    k[i] = key; v[i] = val;
  }
  peekKey(): number { return this.k[0]!; }
  pop(): [number, string] {
    const k = this.k, v = this.v;
    const top: [number, string] = [k[0]!, v[0]!];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        let mk = lk;
        if (l < n && k[l]! < mk) { m = l; mk = k[l]!; }
        if (r < n && k[r]! < mk) { m = r; }
        if (m === i) break;
        k[i] = k[m]!; v[i] = v[m]!; i = m;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

function reverseDijkstra(g: RoadGraph, t: string, stopAt: string): Map<string, number> {
  const dist = new Map<string, number>([[t, 0]]);
  const done = new Set<string>();
  const h = new MinHeap();
  h.push(0, t);
  while (h.size) {
    const [d, u] = h.pop();
    if (done.has(u)) continue;
    if (d !== dist.get(u)) continue;
    done.add(u);
    if (u === stopAt) {
      // settle everything with the same key too (ties don't matter for dt[s]); stop.
      break;
    }
    for (const ei of g.inc.get(u) ?? []) {
      const w = g.lenNkm[ei];
      if (w === null || w === undefined) continue;
      const x = g.edges[ei]!.from;
      const nd = d + w;
      const old = dist.get(x);
      if (old === undefined || nd < old) { dist.set(x, nd); h.push(nd, x); }
    }
  }
  return dist;
}

export const fallbackRouter: RouterPort = {
  name: 'core-fallback-lexdijkstra',
  lexShortest(g, s, t) {
    if (!g.nodes.has(s)) return { ok: false, reason: 'unknown_node', node: s };
    if (!g.nodes.has(t)) return { ok: false, reason: 'unknown_node', node: t };
    if (s === t) return { ok: true, edges: [], length_nkm: 0 };
    const dt = reverseDijkstra(g, t, s);
    const ds = dt.get(s);
    if (ds === undefined) return { ok: false, reason: 'unreachable' };
    // dt values are exact only for settled nodes; tight test w + dt[v] == dt[u] requires settled v.
    // Nodes with dt < ds are all settled (Dijkstra order); nodes on a shortest path have dt ≤ ds.
    const tight = (ei: number, du: number): boolean => {
      const w = g.lenNkm[ei];
      if (w === null || w === undefined) return false;
      const dv = dt.get(g.edges[ei]!.to);
      return dv !== undefined && dv <= ds && w + dv === du;
    };
    const path: number[] = [];
    const seen = new Set<string>([s]);
    let u = s;
    let du = ds;
    let greedyOk = true;
    while (u !== t) {
      let next = -1;
      for (const ei of g.out.get(u) ?? []) if (tight(ei, du)) { next = ei; break; }
      if (next < 0) { greedyOk = false; break; }
      const v = g.edges[next]!.to;
      if (seen.has(v)) { greedyOk = false; break; }
      path.push(next); seen.add(v); u = v; du = dt.get(v)!;
    }
    if (greedyOk) return { ok: true, edges: path, length_nkm: ds };
    // exact fallback: DFS over tight edges in rank order, simple paths only (zero-length cycles)
    const res: number[] = [];
    const vis = new Set<string>([s]);
    const dfs = (x: string): boolean => {
      if (x === t) return true;
      const dx = dt.get(x)!;
      for (const ei of g.out.get(x) ?? []) {
        if (!tight(ei, dx)) continue;
        const y = g.edges[ei]!.to;
        if (vis.has(y)) continue;
        vis.add(y); res.push(ei);
        if (dfs(y)) return true;
        res.pop(); vis.delete(y);
      }
      return false;
    };
    if (dfs(s)) return { ok: true, edges: res, length_nkm: ds };
    return { ok: false, reason: 'unreachable' };
  },
};
