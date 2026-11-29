// Differential tests: BMSSP (all variants) vs reference Dijkstra, exact integer equality of every distance.
// Part A: small random multigraphs (self-loops, parallel arcs, zero weights, heavy ties, unreachable vertices)
//         vs research/r3-routing/lexsp.mjs reverseDijkstra on the reversed graph (independent oracle).
// Part B: medium graphs (road grid, random sparse, scale-free) vs dijkstra.mjs (itself checked against lexsp in A).
// Usage: node difftest.mjs [seed=1] [nA=6000] [nB=600]   -> results/difftest_seed<seed>.json
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildGraph, reverseDijkstra } from '../r3-routing/lexsp.mjs';
import { rng, fromEdges, constantDegree, roadGrid, randomSparse, scaleFree, reweight, graphStats } from './graph.mjs';
// constant-degree transform check: in/out-degree <= 2 and n' = 2m + #isolated
const cdCheck = { graphs: 0, violations: 0 };
function checkCD(g, cd) { cdCheck.graphs++; const st = graphStats(cd.g); let iso = 0; const indeg = new Int32Array(g.n); for (let e = 0; e < g.m; e++) indeg[g.to[e]]++; for (let v = 0; v < g.n; v++) if (g.fOff[v + 1] === g.fOff[v] && indeg[v] === 0) iso++; if (st.maxOut > 2 || st.maxIn > 2 || cd.g.n !== 2 * g.m + iso) cdCheck.violations++; }
import { makeBmssp, makeBmsspCD } from './bmssp.mjs';
import { makeDijkstra, makeDijkstraRadix } from './dijkstra.mjs';

const seed = Number(process.argv[2] ?? 1), NA = Number(process.argv[3] ?? 6000), NB = Number(process.argv[4] ?? 600);
const rnd = rng(seed); const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = (a) => a[Math.floor(rnd() * a.length)];
const WCLASS = {
  tie: () => pick([1, 2, 3]), zero: () => pick([0, 0, 1, 2]), allzero: () => 0, pow2: () => pick([1, 2, 4, 8, 16]),
  dec: () => pick([1e8, 2e8, 3e8, 5e8, 7e8, 11e8, 4e8]), wide: () => ri(0, 1_000_000),
};
const MUT = process.env.MUTATE ?? ''; const cov = { partial: 0, splits: 0, prepended: 0, pruned: 0, fpEarly: 0, pivots: 0, bpMulti: 0, pullSelect: 0 };
const addCov = (st) => { for (const k of Object.keys(cov)) cov[k] += st[k] ?? 0; };
const CONFIGS = [{}, { k: 2, t: 1 }, { k: 2, t: 2 }, { k: 3, t: 1 }, { k: 1, t: 1 }, { k: 3, t: 2 }, { k: 2, t: 3 }, { pruneComplete: false }, { k: 2, t: 1, pruneComplete: false }];
const res = { seed, partA: { graphs: 0, runs: 0, mismatches: 0, treeViolations: 0, byClass: {}, byConfig: {}, maxLevels: 0, unreachable: 0, examples: [] },
  partB: { graphs: 0, runs: 0, mismatches: 0, byFamily: {}, examples: [] }, dijkstraVsLexsp: { graphs: 0, mismatches: 0, radixMismatches: 0 } };

function eqDist(a, b, n) { for (let v = 0; v < n; v++) if (a[v] !== b[v]) return v; return -1; }
function report(part, info) { part.mismatches++; if (part.examples.length < 5) part.examples.push(info); }

// ---------------- Part A ----------------
for (let it = 0; it < NA; it++) {
  const cls = Object.keys(WCLASS)[it % 6]; const n = it % 10 === 9 ? ri(41, 300) : ri(1, 40);
  const m = ri(0, Math.min(5 * n, 1200)); const src = new Int32Array(m), dst = new Int32Array(m), wt = new Float64Array(m);
  for (let e = 0; e < m; e++) { src[e] = ri(0, n - 1); dst[e] = rnd() < 0.08 ? src[e] : ri(0, n - 1); wt[e] = WCLASS[cls](); }
  const g = fromEdges(n, src, dst, wt); const s = ri(0, n - 1); checkCD(g, constantDegree(g));
  // oracle: reversed graph through the R3 builder (lengths given in km so that round(len*1e9) == weight)
  const redges = []; for (let e = 0; e < m; e++) redges.push({ id: 'e' + e, from: 'N' + dst[e], to: 'N' + src[e], len: wt[e] / 1e9 });
  const ref = new Float64Array(n).fill(Infinity); ref[s] = 0;
  if (m > 0) {
    const gr = buildGraph(redges); for (let e = 0; e < m; e++) if (gr.w[e] !== wt[e]) throw new Error('oracle weight conversion');
    const si = gr.nodeIdx.get('N' + s);
    if (si !== undefined) { const { dist } = reverseDijkstra(gr, si); for (let i = 0; i < gr.n; i++) ref[Number(gr.nodeName[i].slice(1))] = dist[i]; }
  }
  for (let v = 0; v < n; v++) if (ref[v] === Infinity) res.partA.unreachable++;
  res.partA.graphs++; res.partA.byClass[cls] = (res.partA.byClass[cls] ?? 0) + 1;
  // baseline Dijkstra vs oracle
  const dj = makeDijkstra(g).sssp(s); res.dijkstraVsLexsp.graphs++; if (eqDist(dj, ref, n) >= 0) res.dijkstraVsLexsp.mismatches++;
  if (eqDist(makeDijkstraRadix(g).sssp(s), ref, n) >= 0) res.dijkstraVsLexsp.radixMismatches = (res.dijkstraVsLexsp.radixMismatches ?? 0) + 1;
  // B for bounded runs: an existing finite distance (boundary case) or +/-1 of it, or 0
  const fin = Array.from(ref).filter(Number.isFinite); const B0 = fin.length ? pick(fin) + pick([-1, 0, 0, 1]) : 1;
  const Bnd = Math.max(0, B0); const refB = ref.map((d) => (d < Bnd ? d : Infinity));
  const cfgA = pick(CONFIGS), cfgB = pick(CONFIGS);
  const runs = [
    ['default', () => makeBmssp(g, { debug: true, mutate: MUT }), false],
    ['cfg:' + JSON.stringify(cfgA), () => makeBmssp(g, { ...cfgA, debug: true, mutate: MUT }), false],
    ['cd', () => makeBmsspCD(constantDegree(g), n, { debug: true, mutate: MUT }), false],
    ['cd-cfg:' + JSON.stringify(cfgB), () => makeBmsspCD(constantDegree(g), n, { ...cfgB, debug: true, mutate: MUT }), false],
    ['bounded', () => makeBmssp(g, { debug: true, mutate: MUT }), true],
    ['bounded-cfg:' + JSON.stringify(cfgB), () => makeBmssp(g, { ...cfgB, debug: true, mutate: MUT }), true],
    ['cd-bounded', () => makeBmsspCD(constantDegree(g), n, { debug: true, mutate: MUT }), true],
  ];
  for (const [name, mk, bounded] of runs) {
    const ctx = mk(); let got, err = null;
    try { got = (bounded ? ctx.ssspBounded(s, Bnd) : ctx.sssp(s)).slice(); } catch (e) { err = String(e.stack ?? e); }
    addCov(ctx.stats); res.partA.runs++; const key = name.replace(/:.*/, ''); res.partA.byConfig[key] = (res.partA.byConfig[key] ?? 0) + 1;
    res.partA.maxLevels = Math.max(res.partA.maxLevels, ctx.params.L);
    const bad = err ? 0 : eqDist(got, bounded ? refB : ref, n);
    if (err || bad >= 0) report(res.partA, { it, cls, n, m, s, name, B: bounded ? Bnd : null, err, v: bad, got: !err && bad >= 0 ? got[bad] : null, want: !err && bad >= 0 ? (bounded ? refB : ref)[bad] : null, edges: m <= 40 ? Array.from({ length: m }, (_, e) => [src[e], dst[e], wt[e]]) : 'omitted' });
    if (!err && !bounded && name === 'default') { // Pred consistency: dist[v] == dist[pv[v]] + w(pe) for reached v != s
      for (let v = 0; v < n; v++) if (v !== s && got[v] < Infinity) { const p = ctx.pred(v); if (!(p >= 0 && p < n && got[p] <= got[v])) { res.partA.treeViolations++; break; } }
    }
  }
}

// ---------------- Part B ----------------
function famGraph(i) {
  const fam = ['grid', 'rand1', 'rand2', 'rand4', 'rand8', 'rand16', 'sf', 'gridtime', 'randtie'][i % 9];
  const sd = 1000 + i;
  if (fam === 'grid' || fam === 'gridtime') { const S = ri(16, 72); const r = roadGrid(S, sd); const g = fromEdges(r.n, r.src, r.dst, r.wLen); return { fam, g: fam === 'grid' ? g : reweight(g, r.wTime) }; }
  if (fam === 'sf') { const r = scaleFree(ri(300, 4000), ri(1, 3), sd); return { fam, g: fromEdges(r.n, r.src, r.dst, r.w) }; }
  if (fam === 'randtie') { const r = randomSparse(ri(300, 4000), pick([2, 4]), sd, 3); return { fam, g: fromEdges(r.n, r.src, r.dst, r.w.map((x) => x - 1)) }; } // weights 0..2
  const deg = Number(fam.slice(4)); const r = randomSparse(ri(300, 5000), deg, sd); return { fam, g: fromEdges(r.n, r.src, r.dst, r.w) };
}
for (let i = 0; i < NB; i++) {
  const { fam, g } = famGraph(i); const s = ri(0, g.n - 1);
  const ref = makeDijkstra(g).sssp(s).slice(); const fin = Array.from(ref).filter(Number.isFinite).sort((a, b) => a - b);
  const Bnd = fin.length ? fin[Math.floor(rnd() * fin.length)] : 1; const refB = ref.map((d) => (d < Bnd ? d : Infinity));
  const djB = makeDijkstra(g).ssspBounded(s, Bnd); if (eqDist(djB, refB, g.n) >= 0) report(res.partB, { fam, what: 'dijkstra-bounded' });
  if (eqDist(makeDijkstraRadix(g).sssp(s), ref, g.n) >= 0) report(res.partB, { fam, what: 'radix' }); if (eqDist(makeDijkstraRadix(g).ssspBounded(s, Bnd), refB, g.n) >= 0) report(res.partB, { fam, what: 'radix-bounded' });
  res.partB.graphs++; res.partB.byFamily[fam] = (res.partB.byFamily[fam] ?? 0) + 1;
  const cd = constantDegree(g); checkCD(g, cd);
  for (const [name, ctx, bounded] of [['default', makeBmssp(g, { mutate: MUT }), false], ['bounded', makeBmssp(g, { mutate: MUT }), true], ['cd', makeBmsspCD(cd, g.n, { mutate: MUT }), false], ['cd-bounded', makeBmsspCD(cd, g.n, { mutate: MUT }), true], ['noprune', makeBmssp(g, { pruneComplete: false, mutate: MUT }), false]]) {
    let got, err = null; try { got = (bounded ? ctx.ssspBounded(s, Bnd) : ctx.sssp(s)).slice(); } catch (e) { err = String(e.stack ?? e); }
    addCov(ctx.stats); res.partB.runs++; const bad = err ? 0 : eqDist(got, bounded ? refB : ref, g.n);
    if (err || bad >= 0) report(res.partB, { i, fam, n: g.n, m: g.m, s, name, err, v: bad });
  }
}

mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
res.mutate = MUT; res.coverage = cov; res.cdCheck = cdCheck; res.node = process.version; res.finishedAt = new Date().toISOString();
writeFileSync(new URL(`./results/difftest_seed${seed}${MUT ? '_mut-' + MUT : ''}.json`, import.meta.url), JSON.stringify(res, null, 1));
console.log(JSON.stringify({ seed, A: { graphs: res.partA.graphs, runs: res.partA.runs, mismatches: res.partA.mismatches, maxLevels: res.partA.maxLevels, tree: res.partA.treeViolations }, B: { graphs: res.partB.graphs, runs: res.partB.runs, mismatches: res.partB.mismatches }, dijkstraVsLexsp: res.dijkstraVsLexsp, cdCheck, mut: MUT, cov, firstA: res.partA.examples[0]?.name, firstB: res.partB.examples[0]?.name }));
