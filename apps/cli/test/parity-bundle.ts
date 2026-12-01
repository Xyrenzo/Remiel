// Node shim with the parity-bundle signature (tests/parity): headless API + bundled data files.
// `REMIEL_MOBILE_BUNDLE=apps/cli/test/parity-bundle.ts node --test tests/parity/parity.test.ts`
// proves the fs-free headless path equals the CLI byte for byte; the mobile bundle must do the same.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as headless from '../src/index.ts';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const opts = { mitigationsCsv: readFileSync(join(ROOT, 'data', 'mitigations.csv'), 'utf8') };
const placesJsonl = readFileSync(join(ROOT, 'data', 'kb', 'places.jsonl'), 'utf8');
export const assessJsonl = (trips: string, roads: string) => headless.assessJsonl(trips, roads, { ...opts, placesJsonl });
export const askJsonl = (questions: string, roads: string, trips: string) => headless.askJsonl(questions, roads, trips, opts);
