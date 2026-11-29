// One benchmark configuration in its own process (so that process.resourceUsage().maxRSS is per configuration).
// argv[2] = JSON spec { family, n, algo: 'prep'|'dijkstra'|'bmssp'|'bmssp-noprune'|'bmssp-cd', sources, B, runs, warmup, seed }
import { benchGraph, constantDegree, distHash, rng } from './graph.mjs';
import { makeBmssp, makeBmsspCD } from './bmssp.mjs';
import { makeDijkstra, makeDijkstraRadix } from './dijkstra.mjs';
import { makeBmssp as makeBmsspV1 } from './bmssp_v1.mjs';
const spec = JSON.parse(process.argv[2]);
const rss = () => Math.round(process.resourceUsage().maxRSS / 1024); // MB (maxRSS is in KiB; peak working set on Windows)
const out = { spec: { ...spec, sources: undefined, B: undefined } };
let t0 = performance.now(); const g = benchGraph(spec.family, spec.n, !!spec.timeWeights); out.buildMs = performance.now() - t0; out.n = g.n; out.m = g.m;
out.rssAfterGraphMB = rss();
if (spec.algo === 'prep') {
  // pick sources with a large out-reach, derive bounds B (quantiles of the finite distances) and reference hashes
  const dj = makeDijkstra(g); const rnd = rng(spec.seed ?? 99); const sources = [], B = { q10: [], q50: [] }, ref = { full: [], q10: [], q50: [] }, reach = [];
  let tries = 0;
  while (sources.length < spec.nSources && tries++ < 500) {
    const s = Math.floor(rnd() * g.n); if (sources.includes(s)) continue;
    const d = dj.sssp(s); const fin = Array.from(d).filter(Number.isFinite); if (fin.length < 0.1 * g.n && tries < 450) continue;
    fin.sort((a, b) => a - b); sources.push(s); reach.push(fin.length); ref.full.push(distHash(d));
    for (const q of ['q10', 'q50']) { const b = fin[Math.floor((q === 'q10' ? 0.1 : 0.5) * (fin.length - 1))] + 1; B[q].push(b); ref[q].push(distHash(dj.ssspBounded(s, b))); }
  }
  Object.assign(out, { sources, B, ref, reach });
} else {
  let ctx; out.preMs = 0;
  if (spec.algo === 'bmssp-cd') { t0 = performance.now(); const cd = constantDegree(g); out.preMs = performance.now() - t0; out.n2 = cd.g.n; out.m2 = cd.g.m; t0 = performance.now(); ctx = makeBmsspCD(cd, g.n); out.allocMs = performance.now() - t0; }
  else { t0 = performance.now(); ctx = spec.algo === 'dijkstra' ? makeDijkstra(g) : spec.algo === 'dijkstra-radix' ? makeDijkstraRadix(g) : spec.algo === 'bmssp-v1' ? makeBmsspV1(g) : makeBmssp(g, { pruneComplete: spec.algo !== 'bmssp-noprune' }); out.allocMs = performance.now() - t0; }
  out.params = ctx.params ?? null; out.rssAfterSetupMB = rss();
  out.modes = {};
  for (const mode of spec.modes) {
    const S = spec.sources, run = (i) => (mode === 'full' ? ctx.sssp(S[i % S.length]) : ctx.ssspBounded(S[i % S.length], spec.B[mode][i % S.length]));
    for (let i = 0; i < spec.warmup; i++) run(i);
    const times = [], relax = [], hashes = [];
    for (let i = 0; i < spec.runs; i++) {
      const a = performance.now(); const d = run(i); times.push(performance.now() - a);
      relax.push(ctx.stats.relax); if (i < S.length) hashes.push(distHash(d));
    }
    out.modes[mode] = { times, relax, hashes, stats: spec.algo.startsWith('bmssp') ? JSON.parse(JSON.stringify(ctx.stats)) : null };
  }
}
out.maxRssMB = rss(); out.node = process.version;
process.stdout.write(JSON.stringify(out) + '\n');
