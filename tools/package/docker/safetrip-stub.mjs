// STUB — NOT the competition CLI. Used only to test the Docker packaging until apps/cli (stream CORE)
// is merged. It computes nothing: every input line gets `insufficient_data` / `abstained: true`.
// An image containing it can only be built with --build-arg ALLOW_STUB=1.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { trips: { type: 'string' }, questions: { type: 'string' }, graph: { type: 'string' }, out: { type: 'string' } },
});
const command = positionals[0];
const input = command === 'assess' ? values.trips : command === 'ask' ? values.questions : undefined;
if (!input || !values.out) {
  console.error('STUB safetrip: assess --trips F [--graph F] --out F | ask --questions F [--graph F] --out F');
  process.exit(2);
}
console.error('WARNING: STUB CLI - no results are computed.');
if (values.graph) readFileSync(values.graph);
const note = 'STUB: the competition CLI is not in this image.';
const lines = readFileSync(input, 'utf8').split(/\r?\n/u).filter((l) => l.trim() !== '');
const out = lines.map((line, i) => {
  let row = {};
  try { row = JSON.parse(line) ?? {}; } catch { /* still one output per input line */ }
  return command === 'assess'
    ? { trip_id: row.trip_id ?? `line-${i + 1}`, risk: 'insufficient_data', segments: [], factors: [], mitigations: [],
        summary_ru: note, summary_kk: note, summary_en: note, stub: true }
    : { qid: row.qid ?? `line-${i + 1}`, answer: note, citations: [], abstained: true, stub: true };
});
writeFileSync(values.out, out.map((r) => JSON.stringify(r)).join('\n') + (out.length ? '\n' : ''));
