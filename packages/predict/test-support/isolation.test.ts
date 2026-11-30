import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

test('safetrip assess and its calculation sidecar have identical bytes with all prediction flags on and off', t => {
  const fixture = join(root, 'tests', 'acceptance', 'fixtures', 'AT-01');
  const folder = mkdtempSync(join(tmpdir(), 'predict-assess-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const run = (bit: '0' | '1') => {
    const out = join(folder, `${bit}.jsonl`);
    const flags = ['psp', 'predict.eta', 'predict.network', 'predict.location'].map(name => `${name}=${bit}`).join(',');
    const result = spawnSync(process.execPath, [
      join(root, 'apps', 'cli', 'src', 'main.ts'), 'assess',
      '--trips', join(fixture, 'trips.jsonl'), '--graph', join(fixture, 'graph.geojson'), '--out', out,
    ], { cwd: root, env: { ...process.env, REMIEL_ROOT: root, REMIEL_FEATURES: flags }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || String(result.error ?? ''));
    const assessment = readFileSync(out);
    const calculations = readFileSync(`${out}.calc.jsonl`);
    assert.ok(assessment.length > 0 && calculations.length > 0);
    return { assessment, calculations };
  };
  assert.deepEqual(run('1'), run('0'));
});

test('core has no package or source dependency on prediction', () => {
  const core = join(root, 'packages', 'core');
  const manifest = readFileSync(join(core, 'package.json'), 'utf8');
  assert.doesNotMatch(manifest, /["']@remiel\/predict["']/);
  const dependencies = /["'](?:@remiel\/predict(?:\/|["'])|(?:\.\.?\/)+(?:packages\/)?predict\/)/;
  const sources = globSync('src/**/*.ts', { cwd: core });
  assert.ok(sources.length > 0);
  for (const path of sources) assert.doesNotMatch(readFileSync(join(core, path), 'utf8'), dependencies, path);
});
