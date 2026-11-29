// Benchmark driver: BMSSP vs binary-heap Dijkstra, one child process per (graph, algorithm).
// Usage: node bench.mjs [--tag=main] [--sizes=1e3,1e4,1e5,1e6] [--families=grid,r2,r4,r8,r16,sf]
//                       [--algos=dijkstra,bmssp,bmssp-cd] [--modes=full,q50,q10] [--cdCap=5e6] [--runsScale=1]
// Output: results/bench_<tag>.json (raw, rewritten after every child) and results/bench_<tag>.csv (summary).
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const tag = arg('tag', 'main'), sizes = arg('sizes', '1e3,1e4,1e5,1e6').split(',').map(Number);
const families = arg('families', 'grid,r2,r4,r8,r16,sf').split(','), algos = arg('algos', 'dijkstra,bmssp,bmssp-cd').split(',');
const modes = arg('modes', 'full,q50,q10').split(','), cdCap = Number(arg('cdCap', '5e6')), runsScale = Number(arg('runsScale', '1'));
const plan = (n) => (n <= 1e4 ? { runs: 15, warmup: 10 } : n <= 1e5 ? { runs: 7, warmup: 3 } : { runs: 5, warmup: 1 });
const here = new URL('.', import.meta.url); const resDir = new URL('./results/', import.meta.url); mkdirSync(resDir, { recursive: true });
const meta = { tag, startedAt: new Date().toISOString(), node: process.version, cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemGB: +(os.totalmem() / 2 ** 30).toFixed(1), platform: `${os.type()} ${os.release()}`,
  note: 'other agents were running concurrently on the same machine unless stated otherwise; timings are noisy upward', sizes, families, algos, modes, cdCap };
const raw = { meta, configs: [] };
const child = (spec) => {
  const r = spawnSync(process.execPath, ['--max-old-space-size=8192', 'bench_child.mjs', JSON.stringify(spec)], { cwd: here, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 45 * 60 * 1000 });
  if (r.status !== 0) return { error: (r.stderr || String(r.error)).slice(-2000) };
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
const rows = [];
const csvHead = 'family,n,m,algo,mode,runs,median_ms,q1_ms,q3_ms,iqr_ms,ratio_vs_dijkstra,relax_median,relax_ratio,maxRssMB,rssDeltaMB,preMs,allocMs,n2,m2,k,t,L,correct';
const flush = () => { writeFileSync(new URL(`bench_${tag}.json`, resDir), JSON.stringify(raw, null, 1)); writeFileSync(new URL(`bench_${tag}.csv`, resDir), [csvHead, ...rows].join('\n') + '\n'); };

for (const n of sizes) for (const family of families) {
  const p = plan(n); const runs = Math.max(5, Math.round(p.runs * runsScale));
  const prep = child({ family, n, algo: 'prep', nSources: 5, seed: 99 });
  const cfg = { family, n, prep, results: {} }; raw.configs.push(cfg);
  if (prep.error) { console.log(family, n, 'prep failed', prep.error.slice(0, 300)); flush(); continue; }
  const djMed = {};
  for (const algo of algos) {
    if (algo === 'bmssp-cd' && 2 * prep.m + prep.n > cdCap) { cfg.results[algo] = { skipped: `n' = ${2 * prep.m} > cdCap ${cdCap}` }; continue; }
    const r = child({ family, n, algo, sources: prep.sources, B: prep.B, modes, runs, warmup: p.warmup }); cfg.results[algo] = r;
    if (r.error) { console.log(family, n, algo, 'FAILED', r.error.slice(0, 300)); flush(); continue; }
    for (const mode of modes) {
      const md = r.modes[mode]; const med = q(md.times, 0.5), q1 = q(md.times, 0.25), q3 = q(md.times, 0.75), rel = q(md.relax, 0.5);
      if (algo === 'dijkstra') djMed[mode] = { med, rel };
      const correct = md.hashes.every((h, i) => h === prep.ref[mode === 'full' ? 'full' : mode][i]);
      const ratio = djMed[mode] ? med / djMed[mode].med : NaN, relRatio = djMed[mode] ? rel / djMed[mode].rel : NaN;
      rows.push([family, prep.n, prep.m, algo, mode, md.times.length, med.toFixed(3), q1.toFixed(3), q3.toFixed(3), (q3 - q1).toFixed(3), ratio.toFixed(2), rel, relRatio.toFixed(2), r.maxRssMB, r.maxRssMB - r.rssAfterGraphMB, (r.preMs ?? 0).toFixed(1), r.allocMs.toFixed(1), r.n2 ?? '', r.m2 ?? '', r.params?.k ?? '', r.params?.t ?? '', r.params?.L ?? '', correct].join(','));
      console.log(`${family} n=${prep.n} m=${prep.m} ${algo} ${mode}: median ${med.toFixed(2)} ms IQR ${(q3 - q1).toFixed(2)} x${ratio.toFixed(2)} relax x${relRatio.toFixed(2)} rss ${r.maxRssMB} MB (+${r.maxRssMB - r.rssAfterGraphMB}) correct=${correct}`);
    }
    flush();
  }
}
meta.finishedAt = new Date().toISOString(); flush();
