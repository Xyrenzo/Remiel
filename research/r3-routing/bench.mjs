// Benchmark: synthetic road-like graph ~50k nodes / ~120k directed edges.
import { buildGraph, lexShortest, reverseDijkstra, timeBoundedReach, HALF_MIN_PER_KM, SCALE } from './lexsp.mjs';
let seed = 7; const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const S = 224, SP = 1.5; // 224x224 jittered grid, ~1.5 km spacing (~336 km square, Mangystau-scale)
const X = new Float64Array(S * S), Y = new Float64Array(S * S);
for (let i = 0; i < S * S; i++) { X[i] = (i % S) * SP + (rnd() - 0.5) * SP * 0.6; Y[i] = Math.floor(i / S) * SP + (rnd() - 0.5) * SP * 0.6; }
const SURF = ['asphalt', 'gravel', 'dirt', 'offroad'];
const edges = []; let k = 0;
const add = (a, b) => {
  const len = Math.round(Math.hypot(X[a] - X[b], Y[a] - Y[b]) * (1 + rnd() * 0.3) * 1000) / 1000; // 3 decimals like OSM-derived
  const surf = SURF[Math.floor(rnd() * 4)]; const oneway = rnd() < 0.04; const id = 'r' + (k++);
  edges.push({ id: id + 'f', from: 'n' + a, to: 'n' + b, len, surf });
  if (!oneway) edges.push({ id: id + 'b', from: 'n' + b, to: 'n' + a, len, surf });
};
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; if (x + 1 < S && rnd() < 0.61) add(i, i + 1); if (y + 1 < S && rnd() < 0.61) add(i, i + S); }
global.gc?.(); const mem0 = process.memoryUsage().heapUsed;
let t0 = performance.now(); const g = buildGraph(edges); const tBuild = performance.now() - t0;
global.gc?.(); const memG = process.memoryUsage().heapUsed - mem0;
// giant component (reverse reach from a central node)
const center = g.nodeIdx.get('n' + (Math.floor(S / 2) * S + Math.floor(S / 2)));
const { dist: dc } = reverseDijkstra(g, center);
const giant = []; for (let i = 0; i < g.n; i++) if (dc[i] < Infinity) giant.push(i);
const pickG = () => giant[Math.floor(rnd() * giant.length)];
const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
// warmup
for (let i = 0; i < 20; i++) lexShortest(g, pickG(), pickG());
const single = [], settled = [], lens = [];
for (let i = 0; i < 300; i++) { const s = pickG(), t = pickG(); const a = performance.now(); const r = lexShortest(g, s, t); single.push(performance.now() - a); if (r) lens.push(r.lenFixed / SCALE); settled.push(reverseDijkstra(g, t, s).settled); }
const full = []; for (let i = 0; i < 30; i++) { const t = pickG(); const a = performance.now(); reverseDijkstra(g, t); full.push(performance.now() - a); }
// corner-to-corner
const c1 = g.nodeIdx.get('n0'), c2 = g.nodeIdx.get('n' + (S * S - 1)); let a = performance.now(); const rc = lexShortest(g, c1, c2); const tCorner = performance.now() - a;
// time-bounded reach: budget 60 min, time weights in half-nano-minutes
const Wt = new Float64Array(g.m); for (let e = 0; e < g.m; e++) Wt[e] = g.w[e] * HALF_MIN_PER_KM[edges[e].surf];
const budget = 60 * 2 * SCALE; const tb = []; let reach;
for (let i = 0; i < 20; i++) { const s = pickG(); const b = performance.now(); reach = timeBoundedReach(g, s, budget, Wt); tb.push(performance.now() - b); }
const partial = reach.intervals.filter(([, f]) => f < 1).length;
console.log(JSON.stringify({
  node: process.version, n: g.n, m: g.m, giant: giant.length, buildMs: +tBuild.toFixed(1), graphHeapMB: +(memG / 1e6).toFixed(1), rssMB: +(process.memoryUsage().rss / 1e6).toFixed(0),
  singlePairMs: { median: +q(single, 0.5).toFixed(2), p95: +q(single, 0.95).toFixed(2), max: +Math.max(...single).toFixed(2) },
  settledMedian: q(settled, 0.5), pathKmMedian: +q(lens, 0.5).toFixed(1),
  fullSSSPms: { median: +q(full, 0.5).toFixed(2), p95: +q(full, 0.95).toFixed(2) },
  corner: { ms: +tCorner.toFixed(2), km: rc && +(rc.lenFixed / SCALE).toFixed(3), edges: rc && rc.edges.length, fallback: rc && rc.fallback },
  timeBounded60min: { medianMs: +q(tb, 0.5).toFixed(2), lastNodes: reach.nodes.length, lastIntervals: reach.intervals.length, lastPartial: partial },
}, null, 1));
