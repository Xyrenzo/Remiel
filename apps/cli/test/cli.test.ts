import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { answerAll } from '../src/ask.ts';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const MAIN = join(ROOT, 'apps', 'cli', 'src', 'main.ts');
const FIX = join(ROOT, 'tests', 'acceptance', 'fixtures', 'AT-01');
const tmp = () => mkdtempSync(join(tmpdir(), 'safetrip-cli-'));
function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
}

test('assess T-001: red/fuel_gap, ТЗ key order first, calc sidecar', () => {
  const out = join(tmp(), 'a.jsonl');
  const r = run(['assess', '--trips', join(FIX, 'trips.jsonl'), '--graph', join(FIX, 'graph.geojson'), '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(out, 'utf8');
  assert.ok(text.endsWith('\n') && !text.startsWith('﻿'));
  const rec = JSON.parse(text.trim());
  assert.deepEqual(Object.keys(rec), ['trip_id', 'risk', 'segments', 'factors', 'mitigations', 'summary_ru', 'summary_kk', 'summary_en', 'missing_fields', 'warnings', 'calc_ref']);
  assert.equal(rec.risk, 'red');
  assert.deepEqual(rec.factors.map((f: { code: string }) => f.code), ['fuel_gap']);
  const calc = readFileSync(`${out}.calc.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(calc.some((c) => c.ref === 'calc:T-001#route'));
});

test('byte-deterministic output; non-AI feature flags do not change assess bytes (isolation)', () => {
  const d = tmp();
  const args = (o: string) => ['assess', '--trips', join(FIX, 'trips.jsonl'), '--graph', join(FIX, 'graph.geojson'), '--out', join(d, o)];
  run(args('1.jsonl'));
  run(args('2.jsonl'), { REMIEL_FEATURES: 'psp=0,predict.eta=0,vehicle.obd=0,routing.backend=bmssp' });
  assert.equal(readFileSync(join(d, '1.jsonl'), 'utf8'), readFileSync(join(d, '2.jsonl'), 'utf8'));
  assert.equal(readFileSync(join(d, '1.jsonl.calc.jsonl'), 'utf8'), readFileSync(join(d, '2.jsonl.calc.jsonl'), 'utf8'));
});

test('broken JSON line → insufficient_data record with parse_error, other lines unaffected', () => {
  const d = tmp();
  const good = readFileSync(join(FIX, 'trips.jsonl'), 'utf8').trim();
  writeFileSync(join(d, 't.jsonl'), `${good}\n{"trip_id": "BAD", oops\n\n`);
  const r = run(['assess', '--trips', join(d, 't.jsonl'), '--graph', join(FIX, 'graph.geojson'), '--out', join(d, 'o.jsonl')]);
  assert.equal(r.status, 0, r.stderr);
  const rows = readFileSync(join(d, 'o.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((x) => [x.trip_id, x.risk]), [['T-001', 'red'], ['BAD', 'insufficient_data']]);
  assert.ok(rows[1].warnings.some((w: { code: string }) => w.code === 'parse_error'));
  assert.ok(rows[1].missing_fields.length > 0);
});

test('usage errors: unknown command, missing --trips, missing graph file', () => {
  assert.equal(run(['frobnicate']).status, 2);
  assert.notEqual(run(['assess', '--out', join(tmp(), 'x')]).status, 0);
  assert.notEqual(run(['assess', '--trips', join(FIX, 'trips.jsonl'), '--graph', 'nope.geojson', '--out', join(tmp(), 'x')]).status, 0);
  assert.equal(run(['--version']).status, 0);
});

test('sos: prepared with coordinates (≤160 ASCII), needs_coordinates without', () => {
  const a = run(['sos', '--description', 'Застряли в песке', '--coordinates', '51.2,43.65', '--people', '2']);
  assert.equal(a.status, 0, a.stderr);
  const ra = JSON.parse(a.stdout);
  assert.equal(ra.status, 'prepared');
  assert.ok(ra.text.length <= 160 && /^[\x20-\x7e]*$/.test(ra.text));
  const b = run(['sos', '--description', 'help']);
  assert.equal(JSON.parse(b.stdout).status, 'needs_coordinates');
});

test('ask Q-001 (ТЗ example): arrival 16:00, sunset 17:00, cites calc:T-001#route present in the sidecar', () => {
  const d = tmp();
  const q = JSON.parse(readFileSync(join(ROOT, 'tests', 'acceptance', 'golden', 'Q-001.question.json'), 'utf8'));
  writeFileSync(join(d, 'qa.jsonl'), JSON.stringify(q) + '\n');
  const r = run(['ask', '--questions', join(d, 'qa.jsonl'), '--trips', join(FIX, 'trips.jsonl'), '--graph', join(FIX, 'graph.geojson'), '--out', join(d, 'a.jsonl')]);
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(readFileSync(join(d, 'a.jsonl'), 'utf8').trim());
  assert.deepEqual(Object.keys(a).slice(0, 4), ['qid', 'answer', 'citations', 'abstained']);
  assert.equal(a.abstained, false);
  assert.deepEqual(a.citations, ['calc:T-001#route']);
  assert.match(a.answer, /16:00.*17:00/);
  const calc = readFileSync(join(d, 'a.jsonl.calc.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const rec = calc.find((c) => c.ref === 'calc:T-001#route');
  assert.equal(rec.values.margin_min, 60);
});

test('ask: a dense failure after setup prints one warning and keeps answering by keywords', async (t) => {
  const written: string[] = [];
  t.mock.method(process.stderr, 'write', (chunk: unknown) => { written.push(String(chunk)); return true; });
  const fail = async (): Promise<never> => { throw new Error('session\nlost'); };
  const embedder = {
    modelId: 'Xenova/bge-m3@4de13258303883538bd53b696b452bf8099f0858:q8:cls:256', dimensions: 1024,
    load: async () => {}, embed: fail, dispose: async () => {},
  };
  const line = (qid: string) => ({ ok: true as const, line: 1, value: { qid, lang: 'en', question: 'Anything worth knowing?' } });
  const { answers } = await answerAll({
    questions: [line('a'), line('b')], trips: [], graph: null, places: [], features: {} as never,
    competition: {} as never, catalogue: [], root: ROOT, embedder,
  });
  t.mock.restoreAll();
  assert.deepEqual(answers.map((a) => [a.qid, a.abstained]), [['a', true], ['b', true]]);
  assert.deepEqual(written, ['safetrip ask: warning: dense runtime failed (session lost); continuing with keyword retrieval\n']);
});
