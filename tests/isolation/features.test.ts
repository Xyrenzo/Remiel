// ADR-011: no feature flag may change the competition output. Compared byte for byte.
// ai.dense / ai.llm may change `ask` only (documented pipeline), never `assess`.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT, SKIP, readJsonl, runCli, tempDir } from '../lib/cli.ts';

const FIX = join(ROOT, 'tests', 'acceptance', 'fixtures');
const flags = JSON.parse(readFileSync(join(ROOT, 'config', 'features.json'), 'utf8')) as Record<string, unknown>;
const flip = (v: unknown): string => (typeof v === 'boolean' ? String(!v) : v === 'dijkstra' ? 'bmssp' : 'dijkstra');
const everyFlag = (value: boolean, backend: string, keys: string[]): string => keys
  .map((k) => (k === 'routing.backend' ? `${k}=${backend}` : `${k}=${value}`)).join(',');

function variants(keys: string[]): string[] {
  return [
    ...keys.map((k) => `${k}=${flip(flags[k])}`),
    everyFlag(false, 'dijkstra', keys),
    everyFlag(true, 'bmssp', keys),
  ];
}

describe('feature-flag isolation', { skip: SKIP }, () => {
  test('assess output is byte-identical under every flag variant', () => {
    // routing ties, multi-day weather, missing data
    for (const id of ['AT-07C', 'AT-13', 'AT-14', 'EX-05', 'EX-06']) {
      const args = [join(FIX, id, 'trips.jsonl'), join(FIX, id, 'graph.geojson')] as const;
      const base = runCli('assess', ...args);
      assert.equal(base.status, 0, base.stderr);
      assert.ok(base.out.length > 0);
      for (const variant of variants(Object.keys(flags))) {
        const run = runCli('assess', ...args, { env: { REMIEL_FEATURES: variant } });
        assert.equal(run.status, 0, `${id} ${variant}: ${run.stderr}`);
        assert.equal(run.out, base.out, `${id}: output differs with REMIEL_FEATURES=${variant}`);
      }
    }
  });

  test('ask output is byte-identical under every non-AI flag variant', () => {
    const dir = tempDir();
    const questions = join(dir, 'qa.jsonl');
    const rows = [...readJsonl(join(FIX, 'AT-11', 'qa.jsonl')), ...readJsonl(join(FIX, 'AT-12', 'qa.jsonl'))];
    writeFileSync(questions, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    writeFileSync(join(dir, 'trips.jsonl'), readFileSync(join(FIX, 'AT-12', 'trips.jsonl')));
    const graph = join(FIX, 'AT-12', 'graph.geojson');
    const base = runCli('ask', questions, graph);
    assert.equal(base.status, 0, base.stderr);
    assert.ok(base.out.length > 0);
    for (const variant of variants(Object.keys(flags).filter((k) => !k.startsWith('ai.')))) {
      const run = runCli('ask', questions, graph, { env: { REMIEL_FEATURES: variant } });
      assert.equal(run.out, base.out, `ask output differs with REMIEL_FEATURES=${variant}`);
    }
  });
});
