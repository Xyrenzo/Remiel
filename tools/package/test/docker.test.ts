// Runs without Docker: the CLI linker, the stub contract and the smoke checks.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { checkOutputs, checkT001, readJsonl } from '../src/smoke-checks.ts';

const here = resolve(import.meta.dirname, '..');
const linker = join(here, 'docker/link-cli.mjs');
const stub = join(here, 'docker/safetrip-stub.mjs');
const temps: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'remiel-docker-')); temps.push(d); return d; };
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

test('link-cli refuses a stub image unless explicitly allowed', () => {
  const app = temp();
  assert.notEqual(spawnSync(process.execPath, [linker, app, '0']).status, 0);
  execFileSync(process.execPath, [linker, app, '1'], { stdio: 'ignore' });
  assert.match(readFileSync(join(app, '.cli-path'), 'utf8'), /safetrip-stub\.mjs$/u);
});

test('link-cli prefers apps/cli bin.safetrip over the stub', () => {
  const app = temp();
  mkdirSync(join(app, 'apps/cli/src'), { recursive: true });
  writeFileSync(join(app, 'apps/cli/package.json'), JSON.stringify({ bin: { safetrip: 'src/main.ts' } }));
  writeFileSync(join(app, 'apps/cli/src/main.ts'), '');
  execFileSync(process.execPath, [linker, app, '1']);
  assert.match(readFileSync(join(app, '.cli-path'), 'utf8'), /main\.ts$/u);
});

test('stub emits one output per input line, including a broken one', () => {
  const dir = temp();
  const lines = ['{"trip_id":"T-001"}', '{broken'];
  writeFileSync(join(dir, 'in.jsonl'), `${lines.join('\n')}\n`);
  execFileSync(process.execPath, [stub, 'assess', '--trips', join(dir, 'in.jsonl'), '--out', join(dir, 'out.jsonl')], { stdio: 'ignore' });
  const out = readJsonl(readFileSync(join(dir, 'out.jsonl'), 'utf8'));
  assert.deepEqual(checkOutputs(lines, out, 'trip_id'), []);
  assert.ok(out.every((r) => r['risk'] === 'insufficient_data' && r['stub'] === true));
});

test('smoke checks accept the ТЗ example and reject a stub-like result', () => {
  const assess = [{ trip_id: 'T-001', risk: 'red', factors: [{ code: 'fuel_gap' }], mitigations: [{ code: 'fuel_at_start' }] }];
  const answers = [{ qid: 'Q-001', abstained: false, citations: ['calc:T-001#route'] }];
  assert.deepEqual(checkT001(assess, answers), []);
  assert.equal(checkT001([{ trip_id: 'T-001', risk: 'insufficient_data' }], []).length, 5);
  assert.deepEqual(checkOutputs(['{"qid":"a"}'], [], 'qid'), ['1 inputs but 0 outputs', 'no output for qid=a']);
});
