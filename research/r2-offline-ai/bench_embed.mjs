// Usage: node bench_embed.mjs <hf_model_id> <pooling:mean|cls> <prefix:e5|none> [threads=4]
import { pipeline, env } from '@huggingface/transformers';
import { passages, passageText, queries, unanswerable } from './data.mjs';
import { BM25, tokStem, tokNaive, tokChar3, detectLang } from './lexical.mjs';
import { writeFileSync } from 'node:fs';

const [model, pooling='mean', prefix='e5', threads='4'] = process.argv.slice(2);
env.cacheDir = process.env.HF_CACHE_DIR;
if (process.env.OFFLINE === '1') { env.allowRemoteModels = false; env.localModelPath = process.env.HF_CACHE_DIR; }
const mb = () => (process.memoryUsage().rss/1e6).toFixed(0);
const rss0 = mb();
let t = performance.now();
const extractor = await pipeline('feature-extraction', model, { dtype: 'q8', session_options: { intraOpNumThreads: +threads, interOpNumThreads: 1 } });
const loadMs = performance.now() - t;
const rssLoad = mb();
const P = prefix === 'e5' ? 'passage: ' : '', Q = prefix === 'e5' ? 'query: ' : '';
const docs = passages.map(passageText);
t = performance.now();
const pe = (await extractor(docs.map(d => P + d), { pooling, normalize: true })).tolist();
const passMs = performance.now() - t;
const embQ = async q => (await extractor([Q + q], { pooling, normalize: true })).tolist()[0];
await embQ('warmup'); await embQ('прогрев');
const lat = [];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const rank = sc => sc.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
const bmNaive = new BM25(docs, tokNaive), bmStem = new BM25(docs, tokStem), bmChar = new BM25(docs, tokChar3);
const rrfW = pairs => { const s = new Array(docs.length).fill(0); for (const [r, w] of pairs) r.forEach((d, pos) => s[d] += w / (60 + pos + 1)); return rank(s); };
const rrf = (...ranks) => rrfW(ranks.map(r => [r, 1]));
const methods = ['bm25_naive', 'bm25_norm_stem', 'bm25_char3', 'dense', 'hybrid_rrf(stem+char3+dense)', 'hybrid_wrrf(dense*1,char3*0.3)'];
const res = {}; for (const m of methods) res[m] = { ru: [0, 0, 0], kk: [0, 0, 0], en: [0, 0, 0] };
const rows = []; let langOk = 0; const goldCos = [];
for (const { lang, q, gold } of queries) {
  t = performance.now(); const qe = await embQ(q); lat.push(performance.now() - t);
  const dense = pe.map(p => dot(p, qe));
  const r = { bm25_naive: rank(bmNaive.scores(q)), bm25_norm_stem: rank(bmStem.scores(q)), bm25_char3: rank(bmChar.scores(q)), dense: rank(dense) };
  r['hybrid_rrf(stem+char3+dense)'] = rrf(r.bm25_norm_stem, r.bm25_char3, r.dense);
  r['hybrid_wrrf(dense*1,char3*0.3)'] = rrfW([[r.dense, 1], [r.bm25_char3, 0.3]]);
  const g = passages.findIndex(p => p.id === gold);
  for (const m of methods) { const pos = r[m].indexOf(g); res[m][lang][0]++; if (pos === 0) res[m][lang][1]++; if (pos < 3) res[m][lang][2]++; }
  goldCos.push(dense[r.dense[0]]);
  const dl = detectLang(q); if (dl === lang) langOk++;
  rows.push({ lang, detected: dl, q, gold, dense_top1: passages[r.dense[0]].id, dense_cos: +dense[r.dense[0]].toFixed(3), hybrid_top1: passages[r['hybrid_rrf(stem+char3+dense)'][0]].id });
}
const unans = [];
for (const { lang, q } of unanswerable) { const qe = await embQ(q); const d = pe.map(p => dot(p, qe)); const top = rank(d)[0]; unans.push({ lang, q, top1: passages[top].id, cos: +d[top].toFixed(3), detected: detectLang(q) }); }
lat.sort((a, b) => a - b);
const out = {
  model, dtype: 'q8', threads: +threads, load_ms: Math.round(loadMs), rss_start_mb: +rss0, rss_after_load_mb: +rssLoad, rss_end_mb: +mb(),
  passages: docs.length, passage_encode_ms_total: Math.round(passMs),
  query_ms: { mean: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(1), p50: +lat[Math.floor(lat.length / 2)].toFixed(1), max: +lat[lat.length - 1].toFixed(1) },
  dim: pe[0].length, langid_acc: `${langOk}/${queries.length}`,
  hits: Object.fromEntries(methods.map(m => [m, Object.fromEntries(Object.entries(res[m]).map(([l, [n, h1, h3]]) => [l, `top1 ${h1}/${n}, top3 ${h3}/${n}`]))])),
  answerable_top1_cos: { min: +Math.min(...goldCos).toFixed(3), mean: +(goldCos.reduce((a, b) => a + b, 0) / goldCos.length).toFixed(3) },
  unanswerable: unans, rows,
};
const name = model.replace(/\W+/g, '_');
writeFileSync(new URL(`../results_${name}.json`, import.meta.url), JSON.stringify(out, null, 1));
const { rows: _, ...summary } = out; console.log(JSON.stringify(summary, null, 1));
for (const x of rows) if (x.dense_top1 !== x.gold || x.hybrid_top1 !== x.gold) console.log('MISS', x.lang, '|', x.q, '| gold', x.gold, '| dense', x.dense_top1, '| hybrid', x.hybrid_top1);
