// CLI contract (ТЗ §5, §7): exact signature, one result per input id, output shape,
// per-line error isolation, --graph override, determinism, offline, time limits.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT, SKIP, readJsonl, runCli, tempDir } from '../lib/cli.ts';
import { FACTOR_CODES, RISKS } from '../lib/match.ts';
import type { Row } from '../lib/match.ts';
import { validate } from '../lib/schema.ts';

const FIX = join(ROOT, 'tests', 'acceptance', 'fixtures');
const T001 = join(FIX, 'AT-01', 'trips.jsonl');
const GRAPH = join(FIX, 'AT-01', 'graph.geojson');
const CITATION = /^(kb:place:[a-z0-9-]+#[a-z_]+|calc:[^#\s]+#[A-Za-z0-9_.:-]+)$/;

function assertAssessShape(row: Row): void {
  const at = `trip ${row['trip_id']}`;
  assert.ok((RISKS as readonly string[]).includes(row['risk']), `${at}: risk ${row['risk']}`);
  for (const name of ['segments', 'factors', 'mitigations']) assert.ok(Array.isArray(row[name]), `${at}: ${name}`);
  for (const s of row['segments'] as Row[]) {
    assert.equal(typeof s['id'], 'string', `${at}: segment id`);
    if (row['risk'] !== 'insufficient_data') {
      assert.equal(typeof s['distance_km'], 'number', `${at}: distance_km`);
      assert.equal(typeof s['drive_min'], 'number', `${at}: drive_min`);
    }
  }
  for (const f of row['factors'] as Row[]) {
    assert.ok((FACTOR_CODES as readonly string[]).includes(f['code']), `${at}: code ${f['code']}`);
    assert.equal(typeof (f['segment'] ?? f['point']), 'string', `${at}: factor location`);
    assert.ok(Number.isInteger(f['day']) && f['day'] >= 1, `${at}: day`);
    assert.ok(f['evidence'] && typeof f['evidence'] === 'object', `${at}: evidence`);
  }
  for (const m of row['mitigations'] as Row[]) assert.equal(typeof m['code'], 'string', `${at}: mitigation code`);
  for (const name of ['summary_ru', 'summary_kk', 'summary_en']) {
    assert.ok(typeof row[name] === 'string' && row[name].length > 0, `${at}: ${name}`);
  }
}

function askInput(): { questions: string; rows: Row[] } {
  const dir = tempDir();
  const rows = [...readJsonl(join(FIX, 'AT-11', 'qa.jsonl')), ...readJsonl(join(FIX, 'AT-12', 'qa.jsonl'))];
  const questions = join(dir, 'qa.jsonl');
  writeFileSync(questions, rows.map((r) => JSON.stringify(r)).join('\n') + '\n{broken\n');
  writeFileSync(join(dirname(questions), 'trips.jsonl'), readFileSync(T001));
  return { questions, rows };
}

describe('safetrip CLI contract', { skip: SKIP }, () => {
  test('assess: T-001 output has the ТЗ §5.1 shape', () => {
    const run = runCli('assess', T001, GRAPH, { blockNetwork: true });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.rows.length, 1);
    assertAssessShape(run.rows[0] as Row);
    assert.ok(!run.stderr.includes('QA_NETWORK_VIOLATION'), run.stderr);
  });

  test('assess: every fixture row has the output shape and each id appears once', () => {
    for (const id of readdirSync(FIX)) {
      const trips = join(FIX, id, 'trips.jsonl');
      const expected = JSON.parse(readFileSync(join(FIX, id, 'expected.json'), 'utf8')) as Row;
      if (expected['command'] !== 'assess' || !existsSync(trips)) continue;
      const run = runCli('assess', trips, join(FIX, id, 'graph.geojson'));
      assert.equal(run.status, 0, `${id}: ${run.stderr}`);
      assert.deepEqual(run.rows.map((r) => r['trip_id']).sort(),
        readJsonl(trips).map((t) => t['trip_id']).sort(), id);
      run.rows.forEach(assertAssessShape);
    }
  });

  test('assess: a broken line, an unknown node and junk values do not break the batch', () => {
    const good = JSON.parse(readFileSync(T001, 'utf8')) as Row;
    const unknown = structuredClone(good);
    unknown['trip_id'] = 'X-unknown-node';
    unknown['days'][0]['nodes'] = ['A', 'ZZZ'];
    const junk = { trip_id: 'X-junk', days: 'tomorrow', vehicle: 7, vehicles: -1, people: 0, water_l: 'much' };
    const extra = { ...structuredClone(good), trip_id: 'X-extra-fields', comment: 'hi', foo: { bar: [1] } };
    const input = join(tempDir(), 'trips.jsonl');
    writeFileSync(input, [JSON.stringify(good), '{not json', '', JSON.stringify(unknown), JSON.stringify(junk),
      JSON.stringify({ trip_id: 'X-empty' }), JSON.stringify(extra), 'null', '[1,2]'].join('\n') + '\n');
    const run = runCli('assess', input, GRAPH, { blockNetwork: true });
    assert.equal(run.status, 0, run.stderr);
    const risk: Record<string, string> = {
      'T-001': 'red', 'X-extra-fields': 'red', 'X-unknown-node': 'insufficient_data',
      'X-junk': 'insufficient_data', 'X-empty': 'insufficient_data',
    };
    for (const [id, want] of Object.entries(risk)) {
      const found = run.rows.filter((r) => r['trip_id'] === id);
      assert.equal(found.length, 1, `exactly one output for ${id}`);
      assert.equal(found[0]?.['risk'], want, id);
    }
  });

  test('assess: CRLF line endings and a UTF-8 BOM are accepted', () => {
    const input = join(tempDir(), 'trips.jsonl');
    writeFileSync(input, '﻿' + JSON.stringify(JSON.parse(readFileSync(T001, 'utf8'))) + '\r\n');
    const run = runCli('assess', input, GRAPH);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.rows[0]?.['risk'], 'red');
  });

  test('assess: identical bytes when run twice (reproducible)', () => {
    const dir = join(FIX, 'AT-14');
    const a = runCli('assess', join(dir, 'trips.jsonl'), join(dir, 'graph.geojson'));
    const b = runCli('assess', join(dir, 'trips.jsonl'), join(dir, 'graph.geojson'));
    assert.ok(a.out.length > 0);
    assert.equal(a.out, b.out);
    assert.ok(a.calcOut.length > 0);
    assert.equal(a.calcOut, b.calcOut);
  });

  test('assess: batch time stays under 5 s per trip', () => {
    const trips = join(FIX, 'AT-14', 'trips.jsonl');
    const run = runCli('assess', trips, join(FIX, 'AT-14', 'graph.geojson'));
    const perTrip = run.ms / readJsonl(trips).length;
    assert.ok(perTrip <= 5000, `${perTrip.toFixed(0)} ms per trip`);
  });

  test('ask: shape, one answer per qid, citation syntax, <= 15 s per question', () => {
    const { questions, rows } = askInput();
    const run = runCli('ask', questions, GRAPH, { blockNetwork: true });
    assert.equal(run.status, 0, run.stderr);
    for (const q of rows) {
      const got = run.rows.filter((r) => r['qid'] === q['qid']);
      assert.equal(got.length, 1, `exactly one answer for ${q['qid']}`);
      const a = got[0] as Row;
      assert.equal(typeof a['answer'], 'string');
      assert.equal(typeof a['abstained'], 'boolean');
      assert.ok(Array.isArray(a['citations']));
      for (const c of a['citations'] as string[]) assert.match(c, CITATION);
      if (!a['abstained']) assert.ok(a['citations'].length > 0, `${q['qid']}: answered without a citation`);
    }
    assert.ok(run.ms / rows.length <= 15_000, `${(run.ms / rows.length).toFixed(0)} ms per question`);
  });

  test('ask: a mixed question names the unavailable information beside its calculation', (t) => {
    const scratch = tempDir();
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const input = join(scratch, 'qa.jsonl');
    const [base] = readJsonl(join(FIX, 'AT-12', 'qa.jsonl'));
    assert.ok(base);
    writeFileSync(input, JSON.stringify({
      ...base, lang: 'en', question: 'Will I arrive before sunset? Is the camp Wi-Fi password known?',
    }) + '\n');
    const run = runCli('ask', input, GRAPH, { trips: T001, blockNetwork: true });
    assert.equal(run.status, 0, run.stderr);
    const [answer] = run.rows;
    assert.ok(answer);
    assert.equal(answer['abstained'], false);
    assert.ok(answer['citations'].includes('calc:T-001#route'));
    assert.match(answer['answer'], /(?:password|credential)/i);
  });

  test('ask: a refusal names the unavailable road conditions', (t) => {
    const scratch = tempDir();
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const input = join(scratch, 'qa.jsonl');
    writeFileSync(input, JSON.stringify({
      qid: 'QA-regression-conditions', lang: 'en', question: 'Will the track be muddy this afternoon?', context: {},
    }) + '\n');
    const run = runCli('ask', input, GRAPH, { blockNetwork: true, env: { REMIEL_FEATURES: 'ai.dense=false' } });
    assert.equal(run.status, 0, run.stderr);
    const [answer] = run.rows;
    assert.ok(answer);
    assert.equal(answer['abstained'], true);
    assert.match(answer['answer'], /(?:mud|road condition|track condition)/i);
  });

  test('ask: a cited place description cannot answer an unrelated personal question', (t) => {
    const scratch = tempDir();
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const input = join(scratch, 'qa.jsonl');
    writeFileSync(input, JSON.stringify({
      qid: 'QA-regression-custodian', lang: 'en',
      question: 'What is the name of the custodian of Shopan-Ata mosque and where does he live?', context: {},
    }) + '\n');
    const run = runCli('ask', input, GRAPH, {
      kb: join(ROOT, 'data', 'kb', 'places.jsonl'), blockNetwork: true, env: { REMIEL_FEATURES: 'ai.dense=false' },
    });
    assert.equal(run.status, 0, run.stderr);
    const [answer] = run.rows;
    assert.ok(answer);
    assert.equal(answer['abstained'], true);
    assert.deepEqual(answer['citations'], []);
  });
});

// Published schemas (ТЗ §5: the team describes the input formats with JSON schemas).
const SCHEMA_DIRS = [join(ROOT, 'data', 'schemas'), join(ROOT, 'packages', 'contracts', 'schemas')];
const schemaFile = (pattern: RegExp): string | null => {
  for (const dir of SCHEMA_DIRS) {
    if (!existsSync(dir)) continue;
    const name = readdirSync(dir).find((n) => pattern.test(n));
    if (name) return join(dir, name);
  }
  return null;
};
const fixtureRows = (file: string, skipCase: (id: string) => boolean): Row[] => readdirSync(FIX)
  .filter((id) => !skipCase(id) && existsSync(join(FIX, id, file)))
  .flatMap((id) => readJsonl(join(FIX, id, file)));
const SPLITS = ['train', 'val'];
const tripDataset = (): Row[] => SPLITS.flatMap((split) => {
  const intentionallyIncomplete = new Set(readJsonl(join(ROOT, 'data', 'trips_labels', `${split}.labels.jsonl`))
    .filter((row) => row['risk'] === 'insufficient_data').map((row) => row['trip_id']));
  return readJsonl(join(ROOT, 'data', `trips_${split}.jsonl`))
    .filter((row) => !intentionallyIncomplete.has(row['trip_id']));
});
const SCHEMAS: [string, RegExp, () => Row[]][] = [
  ['trip input', /^trips?([-_.]input)?\.schema\.json$/, () => fixtureRows('trips.jsonl', (id) => id === 'AT-14' || id === 'AT-14B')],
  ['qa input', /^(question|qa|ask)([-_.]?(input|question))?\.schema\.json$/, () => fixtureRows('qa.jsonl', () => false)],
  ['trip dataset', /^trip\.schema\.json$/, tripDataset],
  ['qa dataset', /^question\.schema\.json$/, () => SPLITS
    .flatMap((split) => readJsonl(join(ROOT, 'data', `qa_${split}.jsonl`)))],
];

describe('published JSON schemas accept the ТЗ-conformant fixtures', () => {
  for (const [label, pattern, samples] of SCHEMAS) {
    const file = schemaFile(pattern);
    test(label, { skip: file ? false : `no ${label} schema published yet` }, () => {
      const schema = JSON.parse(readFileSync(file as string, 'utf8'));
      const dir = dirname(file as string);
      const externals = Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith('.json'))
        .map((n) => [n, JSON.parse(readFileSync(join(dir, n), 'utf8'))]));
      const errors = samples().flatMap((s) => validate(schema, s, schema, '$', externals)
        .map((e) => `${s['trip_id'] ?? s['qid']}: ${e}`));
      assert.deepEqual(errors.slice(0, 20), []);
    });
  }
});

function loadSchema(name: string): ((row: Row) => string[]) | null {
  const file = schemaFile(new RegExp(`^${name}\\.schema\\.json$`));
  if (!file) return null;
  const dir = dirname(file);
  const externals = Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith('.json'))
    .map((n) => [n, JSON.parse(readFileSync(join(dir, n), 'utf8'))]));
  return (row) => validate(externals[`${name}.schema.json`], row, externals[`${name}.schema.json`], '$', externals);
}

describe('CLI outputs validate against the published schemas', { skip: SKIP }, () => {
  test('assess.jsonl', (t) => {
    const check = loadSchema('assess');
    if (!check) return t.skip('assess.schema.json not published');
    for (const id of ['AT-01', 'AT-13', 'AT-14', 'AT-18B', 'EX-08']) {
      const run = runCli('assess', join(FIX, id, 'trips.jsonl'), join(FIX, id, 'graph.geojson'));
      assert.deepEqual(run.rows.flatMap((r) => check(r).map((e) => `${id} ${r['trip_id']} ${e}`)).slice(0, 20), []);
    }
  });

  test('answers.jsonl', (t) => {
    const check = loadSchema('answer');
    if (!check) return t.skip('answer.schema.json not published');
    const { questions } = askInput();
    const run = runCli('ask', questions, GRAPH);
    assert.deepEqual(run.rows.flatMap((r) => check(r).map((e) => `${r['qid']} ${e}`)).slice(0, 20), []);
  });

  test('Q-001 accepts an explicit --trips and resolves its calculation citation', (t) => {
    const check = loadSchema('calc');
    if (!check) return t.skip('calc.schema.json not published');
    const run = runCli('ask', join(FIX, 'AT-12', 'qa.jsonl'), GRAPH, {
      trips: T001, blockNetwork: true,
    });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.calcRows.length > 0);
    assert.deepEqual(run.calcRows.flatMap(check), []);
    assert.ok(run.rows[0]?.['citations'].includes('calc:T-001#route'));
    assert.ok(run.calcRows.some((row) => row['ref'] === 'calc:T-001#route'));
  });
});
