// Graph utilities for the BMSSP study (research code).
// CSR layout is the same as research/r3-routing/lexsp.mjs: { n, m, fOff, fAdj, to, w }
//   out-edges of u: e = fAdj[i] for i in [fOff[u], fOff[u+1]), head to[e], weight w[e]
// Weights are non-negative integers stored in Float64Array (exact while < 2^53).
// Here edges are stored already sorted by tail, so fAdj is the identity permutation.

// mulberry32, identical to research/r3-routing (bench.mjs / proptest.mjs)
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Build CSR from parallel edge arrays (stable counting sort by tail).
export function fromEdges(n, src, dst, wt) {
  const m = src.length;
  const fOff = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) fOff[src[e] + 1]++;
  for (let i = 0; i < n; i++) fOff[i + 1] += fOff[i];
  const pos = fOff.slice(0, n);
  const to = new Int32Array(m), w = new Float64Array(m), orig = new Int32Array(m);
  for (let e = 0; e < m; e++) {
    const x = wt[e];
    if (!(x >= 0) || !Number.isSafeInteger(x)) throw new Error(`weight must be a non-negative safe integer, got ${x}`);
    const p = pos[src[e]]++; to[p] = dst[e]; w[p] = x; orig[p] = e;
  }
  const fAdj = new Int32Array(m); for (let i = 0; i < m; i++) fAdj[i] = i;
  return { n, m, fOff, fAdj, to, w, orig };
}

// Same topology, different weights (weights given in ORIGINAL edge order).
export function reweight(g, wt) { const w = new Float64Array(g.m); for (let i = 0; i < g.m; i++) w[i] = wt[g.orig[i]]; return { ...g, w }; }

// ---------------------------------------------------------------------------------------------
// Road-like jittered grid: exact re-implementation of research/r3-routing/bench.mjs
// (same PRNG call order; S=224, seed=7 reproduces the R3 graph up to vertex numbering).
// Returns edge arrays + length weights (integer nano-km) + time weights (integer half-nano-minutes:
// minutes = t2 / (2e9), t2 = len_nkm * HALF_MIN_PER_KM, i.e. time = 60*len/speed with 60/40/30/15 km/h).
export const SCALE = 1e9;
export const HALF_MIN_PER_KM = [2, 3, 4, 8]; // asphalt, gravel, dirt, offroad
export function roadGrid(S, seed = 7) {
  const rnd = rng(seed); const SP = 1.5; const n = S * S;
  const X = new Float64Array(n), Y = new Float64Array(n);
  for (let i = 0; i < n; i++) { X[i] = (i % S) * SP + (rnd() - 0.5) * SP * 0.6; Y[i] = Math.floor(i / S) * SP + (rnd() - 0.5) * SP * 0.6; }
  const src = [], dst = [], wLen = [], wTime = [];
  const add = (a, b) => {
    const len = Math.round(Math.hypot(X[a] - X[b], Y[a] - Y[b]) * (1 + rnd() * 0.3) * 1000) / 1000;
    const surf = Math.floor(rnd() * 4); const oneway = rnd() < 0.04;
    const L = Math.round(len * SCALE), T = L * HALF_MIN_PER_KM[surf];
    src.push(a); dst.push(b); wLen.push(L); wTime.push(T);
    if (!oneway) { src.push(b); dst.push(a); wLen.push(L); wTime.push(T); }
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; if (x + 1 < S && rnd() < 0.61) add(i, i + 1); if (y + 1 < S && rnd() < 0.61) add(i, i + S); }
  return { n, src: Int32Array.from(src), dst: Int32Array.from(dst), wLen: Float64Array.from(wLen), wTime: Float64Array.from(wTime) };
}

// Uniform random digraph: m = round(n*deg) arcs, endpoints uniform (no self-loops), weights uniform in [1, maxW].
export function randomSparse(n, deg, seed, maxW = 1_000_000) {
  const rnd = rng(seed); const m = Math.round(n * deg);
  const src = new Int32Array(m), dst = new Int32Array(m), w = new Float64Array(m);
  for (let e = 0; e < m; e++) { const a = Math.floor(rnd() * n); let b = Math.floor(rnd() * n); if (n > 1) while (b === a) b = Math.floor(rnd() * n); src[e] = a; dst[e] = b; w[e] = 1 + Math.floor(rnd() * maxW); }
  return { n, src, dst, w };
}

// Undirected Barabasi-Albert (m0 links per new vertex), each link stored as two arcs with independent weights.
export function scaleFree(n, m0, seed, maxW = 1_000_000) {
  const rnd = rng(seed); const ends = []; const src = [], dst = [], w = [];
  const link = (a, b) => { src.push(a); dst.push(b); w.push(1 + Math.floor(rnd() * maxW)); src.push(b); dst.push(a); w.push(1 + Math.floor(rnd() * maxW)); ends.push(a, b); };
  for (let v = 1; v <= Math.min(m0, n - 1); v++) link(v, v - 1);
  for (let v = m0 + 1; v < n; v++) { const chosen = new Set(); while (chosen.size < m0) chosen.add(ends[Math.floor(rnd() * ends.length)]); for (const u of chosen) link(v, u); }
  return { n, src: Int32Array.from(src), dst: Int32Array.from(dst), w: Float64Array.from(w) };
}

// ---------------------------------------------------------------------------------------------
// Constant-degree transformation (Duan et al. 2025, Sec. 2; variant with one node per edge END):
// vertex v with out-degree o and in-degree i becomes a directed zero-weight cycle of max(1, o+i) nodes
// ("ports"); arc e=(u,v,w) becomes (out-port of e at u) -> (in-port of e at v) with weight w.
// Every new node has in-degree <= 2 and out-degree <= 2; n' = 2m + #isolated, m' = m + sum_{c>=2} c.
// Distances are preserved: d'(rep(s), rep(v)) = d(s, v), rep(v) = first node of v's cycle.
export function constantDegree(g) {
  const { n, m, fOff, fAdj, to, w } = g;
  const indeg = new Int32Array(n); for (let e = 0; e < m; e++) indeg[to[e]]++;
  const base = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) base[v + 1] = base[v] + Math.max(1, (fOff[v + 1] - fOff[v]) + indeg[v]);
  const n2 = base[n];
  // port numbering inside the cycle of v: out-ports first (CSR order), then in-ports
  const inFill = new Int32Array(n);
  const inPort = new Int32Array(m); // node id of the in-port of edge e
  for (let u = 0; u < n; u++) for (let i = fOff[u]; i < fOff[u + 1]; i++) { const e = fAdj[i], v = to[e]; inPort[e] = base[v] + (fOff[v + 1] - fOff[v]) + inFill[v]++; }
  const src = [], dst = [], wt = [];
  for (let v = 0; v < n; v++) {
    const c = base[v + 1] - base[v];
    if (c >= 2) for (let j = 0; j < c; j++) { src.push(base[v] + j); dst.push(base[v] + ((j + 1) % c)); wt.push(0); }
    for (let i = fOff[v], j = 0; i < fOff[v + 1]; i++, j++) { const e = fAdj[i]; src.push(base[v] + j); dst.push(inPort[e]); wt.push(w[e]); }
  }
  const g2 = fromEdges(n2, Int32Array.from(src), Int32Array.from(dst), Float64Array.from(wt));
  const rep = base.slice(0, n);
  return { g: g2, rep };
}

export function graphStats(g) {
  let maxOut = 0; const indeg = new Int32Array(g.n); for (let e = 0; e < g.m; e++) indeg[g.to[e]]++;
  let maxIn = 0; for (let v = 0; v < g.n; v++) { maxOut = Math.max(maxOut, g.fOff[v + 1] - g.fOff[v]); maxIn = Math.max(maxIn, indeg[v]); }
  return { n: g.n, m: g.m, maxOut, maxIn };
}

// ---------------------------------------------------------------------------------------------
// Benchmark graph families (fixed seeds). grid: road-like (R3 generator, seed 7), length weights in nano-km.
export const FAMILIES = ['grid', 'r2', 'r4', 'r8', 'r16', 'sf'];
export function benchGraph(family, n, timeWeights = false) {
  if (family === 'grid') { const S = Math.round(Math.sqrt(n)); const r = roadGrid(S, 7); return fromEdges(r.n, r.src, r.dst, timeWeights ? r.wTime : r.wLen); }
  if (family === 'sf') { const r = scaleFree(n, 2, 43); return fromEdges(r.n, r.src, r.dst, r.w); }
  const deg = Number(family.slice(1)); const r = randomSparse(n, deg, 42 + deg); return fromEdges(r.n, r.src, r.dst, r.w);
}

// order-sensitive 32-bit hash of a distance array (finite entries only) + count of finite entries
export function distHash(dist) {
  let h = 0x811c9dc5 | 0, c = 0;
  for (let v = 0; v < dist.length; v++) { const d = dist[v]; if (d === Infinity) continue; c++; const lo = d % 4294967296, hi = Math.floor(d / 4294967296); h = Math.imul(h ^ v, 16777619); h = Math.imul(h ^ (lo | 0), 16777619); h = Math.imul(h ^ hi, 16777619); }
  return `${c}:${(h >>> 0).toString(16)}`;
}
