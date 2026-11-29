// Randomized property test: lexShortest vs brute-force enumeration of all simple paths (exact BigInt arithmetic).
import { buildGraph, lexShortest, ordinal } from './lexsp.mjs';

let seed = Number(process.argv[2] ?? 12345) >>> 0;
const N_TESTS = Number(process.argv[3] ?? 30000);
const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const ID_POOL = []; for (let i = 0; i <= 30; i++) ID_POOL.push('e' + i);
ID_POOL.push('a', 'b', 'A', 'B', 'x1', 'x10', 'x9', '9', '10', '100', 'ä', 'Ж', 'e01', 'e1a', 'e_1', 'E1');
const CLASSES = {
  int: ['1', '2', '3'],                                   // many ties
  dec: ['0.1', '0.2', '0.3', '0.5', '0.7', '1.1', '0.4'], // ties that floats get wrong (0.1+0.2 vs 0.3)
  zero: ['0', '0', '1', '2'],                             // zero-length edges incl. zero cycles & zero self-loops
  mixed: ['0.125', '1', '2.5', '0.375', '3', '1.5'],
};
const dec2big = (s) => { const [i, f = ''] = s.split('.'); return BigInt(i + (f + '000').slice(0, 3)); }; // units of 1e-3 km

function brute(edges, s, t) {
  if (s === t) return { len: 0n, seq: [] };
  const out = new Map(); for (const e of edges) { if (!out.has(e.from)) out.set(e.from, []); out.get(e.from).push(e); }
  let best = null, nBest = 0; const vis = new Set([s]); const cur = []; let curLen = 0n;
  const lexLess = (a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = ordinal(a[i], b[i]); if (c) return c < 0; } return a.length < b.length; };
  (function dfs(u) {
    if (u === t) { const seq = cur.slice(); if (!best || curLen < best.len) { best = { len: curLen, seq }; nBest = 1; } else if (curLen === best.len) { nBest++; if (lexLess(seq, best.seq)) best = { len: curLen, seq }; } return; }
    for (const e of out.get(u) ?? []) { if (vis.has(e.to)) continue; vis.add(e.to); cur.push(e.id); const L = dec2big(e.lenStr); curLen += L; dfs(e.to); curLen -= L; cur.pop(); vis.delete(e.to); }
  })(s);
  if (best) best.count = nBest; return best;
}

const stats = { tests: 0, mismatch: 0, unreachable: 0, sEqT: 0, ties: 0, fallback: 0, floatMismatch: 0, byClass: {} };
for (let it = 0; it < N_TESTS; it++) {
  const cls = Object.keys(CLASSES)[it % 4]; const pool = CLASSES[cls];
  const n = ri(2, 8), m = ri(n, Math.min(3 * n + 2, ID_POOL.length));
  const ids = ID_POOL.slice().sort(() => rnd() - 0.5).slice(0, m); // unique IDs
  const nodes = Array.from({ length: n }, (_, i) => 'N' + i);
  const edges = ids.map((id) => { const lenStr = pick(pool); return { id, from: pick(nodes), to: pick(nodes), lenStr, len: Number(lenStr) }; }); // self-loops & parallel edges allowed
  edges.push({ id: 'zz_anchor', from: nodes[0], to: nodes[0], lenStr: '1', len: 1 }); // ensure node 0 exists
  const s = pick(nodes); let t = pick(nodes); if (rnd() < 0.95) while (t === s) t = pick(nodes);
  const g = buildGraph(edges, process.env.MUTATE === 'natural' ? ((a, b) => a.localeCompare(b, 'en', { numeric: true }) || ordinal(a, b)) : ordinal);
  // nodes that never appear in an edge do not exist in g -> treat as unreachable unless s==t
  const si = g.nodeIdx.get(s), ti = g.nodeIdx.get(t);
  const ref = brute(edges, s, t);
  let got = null;
  if (s === t) got = { lenFixed: 0, edges: [] }; else if (si !== undefined && ti !== undefined) got = lexShortest(g, si, ti);
  stats.tests++; stats.byClass[cls] = (stats.byClass[cls] ?? 0) + 1;
  if (s === t) stats.sEqT++;
  if (!ref) stats.unreachable++;
  if (got?.fallback) stats.fallback++; if (ref && ref.count > 1) stats.ties++; if (ref && ref.count > 1 && s !== t) stats.byClass[cls+'_ties'] = (stats.byClass[cls+'_ties'] ?? 0) + 1;
  const gotSeq = got ? got.edges.map((e) => g.edges[e].id) : null;
  const ok = (!ref && !got) || (ref && got && BigInt(got.lenFixed) === ref.len * 1000000n && JSON.stringify(gotSeq) === JSON.stringify(ref.seq));
  if (!ok) { stats.mismatch++; if (stats.mismatch <= 5) console.log('MISMATCH', JSON.stringify({ cls, s, t, edges: edges.map(e => [e.id, e.from, e.to, e.lenStr]), ref: ref && { len: String(ref.len), seq: ref.seq }, got: got && { len: got.lenFixed, seq: gotSeq } })); }
  // count whether there was a genuine tie among shortest simple paths (ref computed with full enumeration)
  // and whether a naive float-weight router (same greedy, Float km weights, === test) would differ
  if (ref && s !== t) {
    const Wf = new Float64Array(g.m); for (let e = 0; e < g.m; e++) Wf[e] = g.edges[e].len;
    const fl = lexShortest(g, si, ti, Wf);
    const flSeq = fl.edges.map((e) => g.edges[e].id);
    if (JSON.stringify(flSeq) !== JSON.stringify(ref.seq)) stats.floatMismatch++;
  }
}
console.log(JSON.stringify(stats, null, 1));
