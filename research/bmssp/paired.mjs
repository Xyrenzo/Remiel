// Paired in-process timing (robustness check against load drift between child processes):
// one process per (family, n); per round (= one source) every algorithm runs once, order rotated each round.
// Sources = the same 5 sources as the main benchmark (read from results/bench_<tag>.json prep).
// Usage: node paired.mjs <family> <n> <benchTag> [cdCap=6e6]   -> appends a JSON line to results/paired.jsonl
import { readFileSync, appendFileSync } from 'node:fs';
import { benchGraph, constantDegree, distHash } from './graph.mjs';
import { makeDijkstra } from './dijkstra.mjs';
import { makeBmssp, makeBmsspCD } from './bmssp.mjs';
const [family, nStr, tag, capStr] = process.argv.slice(2); const n = Number(nStr), cdCap = Number(capStr ?? 6e6);
const prep = JSON.parse(readFileSync(new URL(`./results/bench_${tag}.json`, import.meta.url))).configs.find((c) => c.family === family && c.n === n).prep;
const g = benchGraph(family, n); const A = { dijkstra: makeDijkstra(g), bmssp: makeBmssp(g) };
if (2 * g.m + g.n <= cdCap) A['bmssp-cd'] = makeBmsspCD(constantDegree(g), g.n);
const names = Object.keys(A), times = Object.fromEntries(names.map((k) => [k, []])); let correct = true;
for (let r = -1; r < prep.sources.length; r++) { // r = -1: warm-up round
  const s = prep.sources[Math.max(0, r)];
  for (let j = 0; j < names.length; j++) {
    const name = names[(j + Math.max(0, r)) % names.length]; const a = performance.now(); const d = A[name].sssp(s); const dt = performance.now() - a;
    if (r >= 0) { times[name].push(dt); if (distHash(d) !== prep.ref.full[r]) correct = false; }
  }
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const out = { family, n: g.n, m: g.m, correct, at: new Date().toISOString(), median: {}, pairedRatio: {} };
for (const k of names) { out.median[k] = med(times[k]); const rs = times[k].map((t, i) => t / times.dijkstra[i]); out.pairedRatio[k] = { median: med(rs), min: Math.min(...rs), max: Math.max(...rs) }; }
out.times = times; appendFileSync(new URL('./results/paired.jsonl', import.meta.url), JSON.stringify(out) + '\n');
console.log(family, g.n, 'correct', correct, names.map((k) => `${k} ${out.median[k].toFixed(1)}ms x${out.pairedRatio[k].median.toFixed(2)} [${out.pairedRatio[k].min.toFixed(2)}-${out.pairedRatio[k].max.toFixed(2)}]`).join(' | '));
