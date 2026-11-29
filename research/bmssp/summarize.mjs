// Builds markdown tables (results/summary.md) from results/bench_*.csv and results/reach.csv.
// Usage: node summarize.mjs [mainTags=main,main1e6]   (later tags override rows with the same family|n|algo|mode)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const R = (f) => new URL(`./results/${f}`, import.meta.url);
const load = (f) => { if (!existsSync(R(f))) return null; const [h, ...lines] = readFileSync(R(f), 'utf8').trim().split('\n'); const keys = h.split(','); return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [keys[i], v]))); };
const fmt = (x) => { x = Number(x); if (!Number.isFinite(x)) return '—'; return x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x >= 1 ? x.toFixed(2) : x.toFixed(3); };
const nfmt = (n) => { n = Number(n); return n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 2 : 0) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n % 1e3 ? 1 : 0) + 'k' : String(n); };
const out = [];
const mainTags = (process.argv[2] ?? 'main,main1e6').split(','); const mainTag = mainTags.join('+');
const merged = new Map(); for (const tg of mainTags) for (const r of load(`bench_${tg}.csv`) ?? []) merged.set(`${r.family}|${r.n}|${r.algo}|${r.mode}`, { ...r, tag: tg });
const main = merged.size ? [...merged.values()].sort((a, b) => Number(a.n) - Number(b.n) || ['grid', 'r2', 'r4', 'r8', 'r16', 'sf'].indexOf(a.family) - ['grid', 'r2', 'r4', 'r8', 'r16', 'sf'].indexOf(b.family)) : null;
if (main) {
  const key = (r) => `${r.family}|${r.n}`; const by = new Map();
  for (const r of main) { if (!by.has(key(r))) by.set(key(r), {}); by.get(key(r))[`${r.algo}|${r.mode}`] = r; }
  const allCorrect = main.every((r) => r.correct === 'true');
  out.push(`### Bench \`${mainTag}\`: all distance hashes equal to Dijkstra: **${allCorrect}** (${main.length} rows)\n`);
  for (const mode of ['full', 'q50', 'q10']) {
    out.push(`#### mode = ${mode}${mode === 'full' ? ' (one-to-all SSSP)' : ` (bounded, B = ${mode === 'q50' ? 'median' : '10% quantile'} of distances + 1)`}\n`);
    out.push('| family | n | m | Dijkstra ms (IQR) | BMSSP ms (IQR) | BMSSP / Dij | BMSSP-CD ms | CD / Dij | relax BMSSP / CD (× Dij) | ΔRSS MB Dij / BMSSP / CD |');
    out.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const [, g] of by) {
      const d = g[`dijkstra|${mode}`], b = g[`bmssp|${mode}`], c = g[`bmssp-cd|${mode}`]; if (!d) continue;
      out.push(`| ${d.family} | ${nfmt(d.n)} | ${nfmt(d.m)} | ${fmt(d.median_ms)} (${fmt(d.iqr_ms)}) | ${b ? `${fmt(b.median_ms)} (${fmt(b.iqr_ms)})` : '—'} | ${b ? `**${b.ratio_vs_dijkstra}×**` : '—'} | ${c ? fmt(c.median_ms) : 'skip'} | ${c ? `${c.ratio_vs_dijkstra}×` : '—'} | ${b ? b.relax_ratio : '—'} / ${c ? c.relax_ratio : '—'} | ${d.rssDeltaMB} / ${b ? b.rssDeltaMB : '—'} / ${c ? c.rssDeltaMB : '—'} |`);
    }
    out.push('');
  }
  out.push('#### Constant-degree transform (preprocessing, excluded from query times)\n');
  out.push('| family | n | m | n′ | m′ | transform ms | k, t, L (on G′) |'); out.push('|---|---|---|---|---|---|---|');
  for (const [, g] of by) { const c = g['bmssp-cd|full']; if (c) out.push(`| ${c.family} | ${nfmt(c.n)} | ${nfmt(c.m)} | ${nfmt(c.n2)} | ${nfmt(c.m2)} | ${fmt(c.preMs)} | ${c.k}, ${c.t}, ${c.L} |`); }
  out.push('');
  // geometric means of ratios per algorithm and mode
  out.push('#### Geometric mean of time ratios vs Dijkstra (all families and sizes where both ran)\n');
  out.push('| algo | full | q50 | q10 |'); out.push('|---|---|---|---|');
  for (const algo of ['bmssp', 'bmssp-cd']) {
    const gm = (mode) => { const xs = main.filter((r) => r.algo === algo && r.mode === mode).map((r) => Number(r.ratio_vs_dijkstra)).filter((x) => x > 0); return xs.length ? `${Math.exp(xs.reduce((a, x) => a + Math.log(x), 0) / xs.length).toFixed(2)}× (min ${Math.min(...xs).toFixed(2)}, max ${Math.max(...xs).toFixed(2)}, ${xs.length} cfgs)` : '—'; };
    out.push(`| ${algo} | ${gm('full')} | ${gm('q50')} | ${gm('q10')} |`);
  }
  out.push('');
}
for (const tag of ['ablation', 'radix']) {
  const t = load(`bench_${tag}.csv`); if (!t) continue;
  out.push(`### Bench \`${tag}\` (all correct: ${t.every((r) => r.correct === 'true')})\n`);
  out.push('| family | n | m | algo | mode | median ms (IQR) | × Dijkstra | relax × Dij | ΔRSS MB |'); out.push('|---|---|---|---|---|---|---|---|---|');
  for (const r of t) out.push(`| ${r.family} | ${nfmt(r.n)} | ${nfmt(r.m)} | ${r.algo} | ${r.mode} | ${fmt(r.median_ms)} (${fmt(r.iqr_ms)}) | ${r.ratio_vs_dijkstra} | ${r.relax_ratio} | ${r.rssDeltaMB} |`);
  out.push('');
}
const reach = load('reach.csv');
if (reach) {
  out.push(`### Reachability (road grid, time weights; mismatches total: ${reach.reduce((a, r) => a + Number(r.mismatches), 0)})\n`);
  out.push('| grid | n | budget | reached (median) | Dij-bounded ms | Dij-lazy ms | R3 timeBoundedReach ms | BMSSP ms | BMSSP / Dij-bounded | BMSSP / Dij-lazy | BMSSP-CD ms |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|');
  const by = new Map(); for (const r of reach) { const k = `${r.S}|${r.budget_min}`; if (!by.has(k)) by.set(k, {}); by.get(k)[r.algo] = r; }
  for (const [, g] of by) { const a = g['dijkstra-bounded'], z = g['dijkstra-lazy'], r3 = g['r3-timeBoundedReach'], b = g.bmssp, c = g['bmssp-cd'];
    out.push(`| ${a.S}² | ${nfmt(a.n)} | ${a.budget_min} min | ${a.reached_median} | ${fmt(a.median_ms)} | ${fmt(z.median_ms)} | ${fmt(r3.median_ms)} | ${fmt(b.median_ms)} | **${b.ratio_vs_dijkstra_bounded}×** | ${b.ratio_vs_dijkstra_lazy}× | ${fmt(c.median_ms)} |`); }
  out.push('');
}
writeFileSync(R('summary.md'), out.join('\n') + '\n');
console.log(`wrote results/summary.md (${out.length} lines)`);
