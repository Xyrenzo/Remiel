// Reachability ("search zone"): bounded BMSSP vs time-bounded Dijkstra on the road-like grid with time weights
// (t = 60*len/speed, speeds 60/40/30/15 km/h; integer half-nano-minutes as in R3). Budgets 15/30/60/120 min.
// Reachable within T  <=>  d <= T  <=>  d < T+1 (integer weights), so every algorithm is run with B = T2 + 1.
// Usage: node reach.mjs [--sizes=224,316,1000] [--sources=20]  -> results/reach.json, results/reach.csv
import { writeFileSync, mkdirSync } from 'node:fs';
import { timeBoundedReach } from '../r3-routing/lexsp.mjs';
import { roadGrid, fromEdges, constantDegree, rng, SCALE } from './graph.mjs';
import { makeDijkstra, makeDijkstraLazy } from './dijkstra.mjs';
import { makeBmssp, makeBmsspCD } from './bmssp.mjs';
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const sizes = arg('sizes', '224,316,1000').split(',').map(Number), NS = Number(arg('sources', '20')), BUDGETS = [15, 30, 60, 120];
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
const out = { startedAt: new Date().toISOString(), node: process.version, note: 'in-process; other agents running concurrently (noisy)', configs: [] }; const rows = [];
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
for (const S of sizes) {
  const r = roadGrid(S, 7); const g = fromEdges(r.n, r.src, r.dst, r.wTime);
  let t0 = performance.now(); const cd = constantDegree(g); const cdMs = performance.now() - t0;
  const A = { 'dijkstra-bounded': makeDijkstra(g), 'dijkstra-lazy': makeDijkstraLazy(g), bmssp: makeBmssp(g), 'bmssp-cd': makeBmsspCD(cd, g.n) };
  // sources: seeded, inside the giant component (full SSSP reaches >= 50% of vertices)
  const rnd = rng(2026); const src = []; while (src.length < NS) { const s = Math.floor(rnd() * g.n); const d = A['dijkstra-bounded'].sssp(s); let c = 0; for (const x of d) if (x < Infinity) c++; if (c >= 0.5 * g.n) src.push(s); }
  const cfg = { S, n: g.n, m: g.m, cdMs, n2: cd.g.n, m2: cd.g.m, params: A.bmssp.params, budgets: {} };
  for (const T of BUDGETS) {
    const T2 = T * 2 * SCALE, B = T2 + 1; const times = {}, relax = {}; for (const k of [...Object.keys(A), 'r3-timeBoundedReach']) { times[k] = []; relax[k] = []; }
    const reached = []; let mismatches = 0;
    for (let rep = -1; rep < src.length; rep++) { // rep -1 = warmup on source 0
      const s = src[Math.max(0, rep)]; const ref = {};
      for (const name of [...Object.keys(A), 'r3-timeBoundedReach']) {
        const a = performance.now(); let res;
        if (name === 'r3-timeBoundedReach') res = timeBoundedReach(g, s, T2, g.w);
        else if (name === 'dijkstra-lazy') res = A[name].bounded(s, B);
        else res = A[name].ssspBounded(s, B);
        const dt = performance.now() - a; if (rep < 0) continue;
        times[name].push(dt); relax[name].push(A[name]?.stats?.relax ?? NaN);
        // canonical form for the equality check: vertices with d <= T in ascending order, hashed with exact (lo, hi) of d
        let vs, dd;
        if (name === 'dijkstra-lazy') { vs = Int32Array.from(res).sort(); dd = A[name].dist; }
        else { dd = name === 'r3-timeBoundedReach' ? res.dist : res; const tmp = []; for (let v = 0; v < g.n; v++) if (dd[v] <= T2) tmp.push(v); vs = tmp; }
        let hsh = 0x811c9dc5 | 0; for (const v of vs) { const d = dd[v]; hsh = Math.imul(hsh ^ v, 16777619); hsh = Math.imul(hsh ^ (d % 4294967296), 16777619); hsh = Math.imul(hsh ^ Math.floor(d / 4294967296), 16777619); }
        const key = vs.length + ':' + (hsh >>> 0).toString(16); const pairs = vs;
        if (name === 'dijkstra-bounded') { ref.key = key; reached.push(pairs.length); } else if (key !== ref.key) mismatches++;
      }
    }
    const summ = {}; for (const k of Object.keys(times)) summ[k] = { median: q(times[k], 0.5), q1: q(times[k], 0.25), q3: q(times[k], 0.75), relaxMedian: q(relax[k].filter(Number.isFinite), 0.5) || null };
    const ratio = (k) => summ[k].median / summ['dijkstra-bounded'].median; const ratioLazy = (k) => summ[k].median / summ['dijkstra-lazy'].median;
    cfg.budgets[T] = { reachedMedian: q(reached, 0.5), reachedMin: Math.min(...reached), reachedMax: Math.max(...reached), mismatches, summ, times };
    for (const k of Object.keys(summ)) rows.push([S, g.n, g.m, T, q(reached, 0.5), k, summ[k].median.toFixed(3), summ[k].q1.toFixed(3), summ[k].q3.toFixed(3), ratio(k).toFixed(2), ratioLazy(k).toFixed(2), summ[k].relaxMedian ?? '', mismatches].join(','));
    console.log(`S=${S} n=${g.n} T=${T}min reached~${q(reached, 0.5)} mism=${mismatches} ` + Object.keys(summ).map((k) => `${k} ${summ[k].median.toFixed(2)}ms`).join(' | '));
  }
  out.configs.push(cfg);
  writeFileSync(new URL('./results/reach.json', import.meta.url), JSON.stringify(out, null, 1));
  writeFileSync(new URL('./results/reach.csv', import.meta.url), ['S,n,m,budget_min,reached_median,algo,median_ms,q1_ms,q3_ms,ratio_vs_dijkstra_bounded,ratio_vs_dijkstra_lazy,relax_median,mismatches', ...rows].join('\n') + '\n');
}
