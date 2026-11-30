// ТЗ Appendix A (AT-01..AT-18) and extra boundary cases against the CLI as a black box.
//   node --test tests/acceptance/acceptance.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ROOT, SKIP, runCli } from '../lib/cli.ts';
import { checkAsk, checkAssess } from '../lib/match.ts';
import type { Row } from '../lib/match.ts';

const FIXTURES = join(ROOT, 'tests', 'acceptance', 'fixtures');

describe('acceptance fixtures (black box)', { skip: SKIP }, () => {
  for (const id of readdirSync(FIXTURES).sort()) {
    const dir = join(FIXTURES, id);
    const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Row;
    test(`${id} ${expected['title']}`, () => {
      const assess = expected['command'] === 'assess';
      const run = runCli(assess ? 'assess' : 'ask', join(dir, assess ? 'trips.jsonl' : 'qa.jsonl'),
        join(dir, 'graph.geojson'), { blockNetwork: true });
      assert.equal(run.status, 0, `exit ${run.status}: ${run.stderr.slice(-2000)}`);
      assert.equal(run.rows.length, expected['expect'].length, 'one output per input id');
      const key = assess ? 'trip_id' : 'qid';
      const problems: string[] = [];
      for (const want of expected['expect'] as Row[]) {
        const row = run.rows.find((r) => r[key] === want[key]);
        const found = assess ? checkAssess(row, want) : checkAsk(row, want);
        problems.push(...found.map((p) => `${want[key]}: ${p}`));
      }
      assert.deepEqual(problems, []);
    });
  }
});
