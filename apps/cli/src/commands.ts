// Command runners for safetrip. Owner: CORE (S1).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import type { LonLat, SosRequest } from '@remiel/contracts';
import type { DenseIndex } from '@remiel/ai';
import type { Embedder } from '@remiel/contracts/ai-runtime';
import { ANSWER_KEY_ORDER, LANGS } from '@remiel/contracts';
import * as config from '@remiel/core/config';
import * as mitigations from '@remiel/core/mitigations';
import * as parse from '@remiel/core/parse';
import * as risk from '@remiel/core/risk';
import * as sos from '@remiel/core/sos';
import { assessTrips } from './assess.ts';
import { sacredRulesFrom } from './kbrules.ts';
import { dataDir, findRoot, modelDirs, ordered, parseJsonl, readJsonIf, readText, toJsonl, writeAtomic } from './io.ts';

export type Flags = Record<string, string | true>;

function str(f: Flags, k: string): string | null {
  const v = f[k];
  return typeof v === 'string' && v.length ? v : null;
}
function need(f: Flags, k: string): string {
  const v = str(f, k);
  if (!v) throw new Error(`missing --${k}`);
  return v;
}

export function defaultGraphPath(root: string): string | null {
  const candidates = [
    resolve('geo', 'roads.geojson'),
    join(root, 'geo', 'roads.geojson'),
    join(dataDir(root), 'geo', 'roads.geojson'),
    join(dataDir(root), 'geo', 'roads.geojson.gz'),
  ];
  for (const p of candidates) if (existsSync(p)) return p;
  return null;
}

export function loadGraph(f: Flags, root: string, required: boolean): parse.RoadGraph | null {
  const p = str(f, 'graph') ?? defaultGraphPath(root);
  if (!p) {
    if (required) throw new Error('no graph: pass --graph <roads.geojson> (default geo/roads.geojson, data/geo/roads.geojson[.gz] not found)');
    return null;
  }
  if (!existsSync(p)) throw new Error(`graph file not found: ${p}`);
  let doc: unknown;
  try { doc = JSON.parse(p.endsWith('.gz') ? gunzipSync(readFileSync(p)).toString('utf8') : readText(p)); } catch (e) { throw new Error(`graph is not valid JSON: ${(e as Error).message}`); }
  return parse.parseGraph(doc);
}

function loadSettings(root: string) {
  const feats = config.resolveFeatures(readJsonIf(join(root, 'config', 'features.json')), process.env['REMIEL_FEATURES']);
  const compJson = readJsonIf(join(root, 'config', 'competition.json'));
  const comp = config.resolveCompetition(compJson);
  comp.value.missingPolicy = risk.missingPolicyFromConfig(compJson); // RISK's strict ADR-005 switch (throws on unknown)
  const csv = join(dataDir(root), 'mitigations.csv');
  const catalogue = existsSync(csv) ? mitigations.parseMitigationsCsv(readText(csv)) : [];
  if (!catalogue.length) process.stderr.write('safetrip: warning: data/mitigations.csv not found; no mitigations\n');
  for (const w of [...feats.warnings, ...comp.warnings]) process.stderr.write(`safetrip: warning: ${w.code}: ${w.message}\n`);
  return { features: feats.value, competition: comp.value, catalogue };
}

export function runAssess(f: Flags): number {
  const root = findRoot();
  const trips = need(f, 'trips');
  const out = need(f, 'out');
  if (!existsSync(trips)) throw new Error(`trips file not found: ${trips}`);
  const graph = loadGraph(f, root, true)!;
  const s = loadSettings(root);
  const lines = parseJsonl(readText(trips));
  const res = assessTrips(lines, graph, { competition: s.competition, catalogue: s.catalogue, hasSacredRules: sacredRulesFrom(loadPlaces(root, f, true)) });
  writeAtomic(out, toJsonl(res.records));
  writeAtomic(`${out}.calc.jsonl`, toJsonl(res.calc));
  const counts = new Map<string, number>();
  for (const r of res.records) counts.set(String(r['risk']), (counts.get(String(r['risk'])) ?? 0) + 1);
  process.stderr.write(`safetrip assess: ${res.records.length} trips → ${out} (${[...counts].map(([k, v]) => `${k} ${v}`).join(', ')}); graph ${graph.edges.length} edges, warnings ${graph.warnings.length}\n`);
  return 0;
}

function loadPlaces(root: string, f: Flags, quiet = false): unknown[] {
  const p = str(f, 'kb') ?? join(dataDir(root), 'kb', 'places.jsonl');
  if (!existsSync(p)) {
    if (!quiet) process.stderr.write(`safetrip ask: warning: KB not found at ${p}; KB questions will abstain\n`);
    return [];
  }
  return parseJsonl(readText(p)).filter((l) => l.ok).map((l) => l.value);
}

export async function runAsk(f: Flags): Promise<number> {
  const { answerAll } = await import('./ask.ts');
  const root = findRoot();
  const qpath = need(f, 'questions');
  const out = need(f, 'out');
  if (!existsSync(qpath)) throw new Error(`questions file not found: ${qpath}`);
  const s = loadSettings(root);
  const graph = loadGraph(f, root, false);
  const explicit = str(f, 'trips');
  if (explicit && !existsSync(explicit)) throw new Error(`trips file not found: ${explicit}`);
  const tripPaths = explicit ? [explicit] : findTrips([qpath, str(f, 'graph')]);
  const tripLines = tripPaths.flatMap((p) => parseJsonl(readText(p)));
  const tripsPath = tripPaths.length ? tripPaths.join(', ') : null;
  const places = loadPlaces(root, f);
  const dense = s.features['ai.dense'] && places.length && !f['no-dense'] ? await loadDense(root) : null;
  const res = await answerAll({
    questions: parseJsonl(readText(qpath)), trips: tripLines, graph, places,
    competition: s.competition, catalogue: s.catalogue, features: s.features, root,
    ...(dense ? { embedder: dense.embedder, ...(dense.index ? { denseIndex: dense.index } : {}) } : {}),
  });
  writeAtomic(out, toJsonl(res.answers.map((a) => ordered(a, ANSWER_KEY_ORDER))));
  writeAtomic(`${out}.calc.jsonl`, toJsonl(res.calc));
  const abst = res.answers.filter((a) => a.abstained).length;
  process.stderr.write(`safetrip ask: ${res.answers.length} answers → ${out} (abstained ${abst}); trips ${tripsPath ?? 'none'}\n`);
  return 0;
}

/** Offline dense retrieval (ai.dense): BGE-M3 ONNX via @remiel/ai-runtime/node; any failure → lexical only + warning. */
async function loadDense(root: string): Promise<{ embedder: Embedder; index: DenseIndex | null } | null> {
  const dir = modelDirs(root).map((d) => join(d, 'Xenova', 'bge-m3')).find((d) => existsSync(join(d, 'onnx', 'model_quantized.onnx')));
  if (!dir) { process.stderr.write('safetrip ask: warning: ai.dense on but BGE-M3 model not found; lexical retrieval only\n'); return null; }
  try {
    const rt = await import('@remiel/ai-runtime');
    const node = await import('@remiel/ai-runtime/node');
    const embedder = node.createNodeEmbedder(rt.BGE_M3, dir, 4);
    const ip = join(dataDir(root), 'kb', 'dense_index.bge-m3.json');
    const index = existsSync(ip) ? JSON.parse(readText(ip)) as DenseIndex : null;
    return { embedder, index };
  } catch (e) {
    process.stderr.write(`safetrip ask: warning: dense retrieval unavailable (${(e as Error).message}); lexical only\n`);
    return null;
  }
}

/**
 * If --trips is not given (the ТЗ §5 `ask` command has no such flag, yet a question's context names a trip_id),
 * every trips*.jsonl next to the questions file, then next to --graph, then in the working directory.
 * The first record of a trip_id wins; only trips that questions refer to are assessed.
 */
function findTrips(near: readonly (string | null)[]): string[] {
  const dirs = [...new Set([...near.filter((p): p is string => !!p).map((p) => resolve(p, '..')), resolve('.')])];
  const found: string[] = [];
  for (const dir of dirs) {
    try {
      for (const n of readdirSync(dir).filter((n) => /^trips.*\.jsonl$/u.test(n)).sort()) {
        const p = join(dir, n);
        if (!found.includes(p)) found.push(p);
      }
    } catch { /* unreadable directory: skip */ }
  }
  return found;
}

export function runSos(f: Flags): number {
  let req: Partial<SosRequest> = {};
  const inp = str(f, 'input');
  if (inp) req = JSON.parse(readText(inp)) as Partial<SosRequest>;
  const d = str(f, 'description') ?? str(f, '_');
  if (d) req.description = d;
  const c = str(f, 'coordinates');
  if (c) {
    const [lon, lat] = c.split(/[ ,;]+/u).map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat)) req.coordinates = [lon!, lat!] as LonLat;
  }
  const people = str(f, 'people');
  if (people && /^\d+$/u.test(people)) req.people = Number(people);
  for (const [flag, key] of [['vehicle', 'vehicle'], ['water-l', 'water_l'], ['checkin-at', 'checkin_at'], ['trip-id', 'trip_id']] as const) {
    const v = str(f, flag);
    if (v) (req as Record<string, unknown>)[key] = v;
  }
  const lang = str(f, 'lang');
  if (lang && (LANGS as readonly string[]).includes(lang)) req.lang = lang as SosRequest['lang'];
  if (typeof req.description !== 'string') req.description = '';
  const res = sos.buildSos(req as SosRequest);
  const text = JSON.stringify(res) + '\n';
  const out = str(f, 'out');
  if (out) writeAtomic(out, text); else process.stdout.write(text);
  return res.status === 'prepared' ? 0 : 3;
}
