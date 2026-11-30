// Parity CLI <-> mobile bundle (architecture §7: byte-identical results on the same inputs).
// Set
//   REMIEL_MOBILE_BUNDLE=<path to an ESM module>
// exporting
//   assessJsonl(tripsJsonl: string, roadsGeojson: string): string | Promise<string>
//   askJsonl(questionsJsonl: string, roadsGeojson: string, tripsJsonl: string): string | Promise<string>
// that returns exactly the text the CLI writes to --out.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, SKIP, runCli, tempDir } from '../lib/cli.ts';

const FIX = join(ROOT, 'tests', 'acceptance', 'fixtures');
const bundle = process.env['REMIEL_MOBILE_BUNDLE'];
const skip = SKIP || (bundle ? false : 'mobile bundle not published (set REMIEL_MOBILE_BUNDLE)');

describe('parity: CLI vs mobile bundle', { skip }, () => {
  test('assess bytes match on every assess fixture', async () => {
    const mobile = await import(pathToFileURL(resolve(bundle as string)).href);
    let compared = 0;
    for (const id of readdirSync(FIX).sort()) {
      const trips = join(FIX, id, 'trips.jsonl');
      if (!existsSync(trips) || existsSync(join(FIX, id, 'qa.jsonl'))) continue;
      const graph = join(FIX, id, 'graph.geojson');
      const cli = runCli('assess', trips, graph);
      assert.equal(cli.status, 0, cli.stderr);
      const app = await mobile.assessJsonl(readFileSync(trips, 'utf8'), readFileSync(graph, 'utf8'));
      assert.equal(app, cli.out, id);
      compared += 1;
    }
    assert.ok(compared > 30);
  });

  test('ask bytes match for refusal and trip-aware calculation with an empty KB', async (t) => {
    const mobile = await import(pathToFileURL(resolve(bundle as string)).href);
    // This bundle API accepts only questions, roads and trips. Match its empty KB on the CLI.
    const scratch = tempDir();
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const kb = join(scratch, 'places.jsonl');
    writeFileSync(kb, '');
    for (const id of ['AT-11', 'AT-12']) {
      const graph = join(FIX, id, 'graph.geojson');
      const questions = join(FIX, id, 'qa.jsonl');
      const tripsPath = join(FIX, id, 'trips.jsonl');
      const trips = existsSync(tripsPath) ? tripsPath : undefined;
      const cli = runCli('ask', questions, graph, {
        trips, kb, blockNetwork: true, env: { REMIEL_FEATURES: 'ai.dense=false,ai.llm=false' },
      });
      assert.equal(cli.status, 0, cli.stderr);
      const app = await mobile.askJsonl(readFileSync(questions, 'utf8'), readFileSync(graph, 'utf8'),
        trips ? readFileSync(trips, 'utf8') : '');
      assert.equal(app, cli.out, id);
    }
  });
});
