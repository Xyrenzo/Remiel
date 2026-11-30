// Tourist-question coverage check: runs `safetrip ask` on tourist-questions.jsonl and reports, per
// question, whether it abstained and whether a citation points at one of the expected KB fields.
// The traveller stands in Aktau. It measures coverage on our own set, not factual correctness.
// usage: node research/ai-eval/tourist-eval.ts [--out <report.json>] [--kb <places.jsonl>] [--show]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

interface Item {
  qid: string; lang: 'kk' | 'ru' | 'en'; topic: string; question: string;
  expect: string[]; may_abstain?: boolean; must_abstain?: boolean;
}

const root = resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
const lines = (text: string) => text.split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
const items: Item[] = lines(readFileSync(join(import.meta.dirname, 'tourist-questions.jsonl'), 'utf8'));
const kb = resolve(flag('--kb') ?? join(root, 'data/kb/places.jsonl'));
const aktau = lines(readFileSync(kb, 'utf8')).find(place => place.id === 'np-aktau').graph.node_id;

const dir = mkdtempSync(join(tmpdir(), 'tourist-'));
const input = join(dir, 'questions.jsonl');
const output = join(dir, 'answers.jsonl');
writeFileSync(input, items.map(({ qid, lang, question }) =>
  JSON.stringify({ qid, lang, question, context: { node: aktau, now: '2026-12-01T09:00:00+05:00' } })).join('\n') + '\n');
const run = spawnSync(process.execPath, [join(root, 'apps/cli/src/main.ts'), 'ask',
  '--questions', input, '--out', output, '--kb', kb], { cwd: root, encoding: 'utf8' });
if (run.status !== 0) throw new Error(`ask failed: ${run.stderr}`);
const answers = new Map(lines(readFileSync(output, 'utf8')).map(answer => [answer.qid, answer]));

const matches = (expected: string, citation: string) =>
  expected === 'calc' ? citation.startsWith('calc:') : citation === `kb:place:${expected}`;
const rows = items.map(item => {
  const answer = answers.get(item.qid);
  const onTarget = !answer.abstained && answer.citations.some((c: string) => item.expect.some(e => matches(e, c)));
  // outcome: target = answered from an expected field; honest = expected refusal; other = answered elsewhere
  const outcome = item.must_abstain ? (answer.abstained ? 'honest' : 'wrong') :
    answer.abstained ? (item.may_abstain ? 'honest' : 'abstained') : onTarget ? 'target' : 'other';
  return { ...item, outcome, answer: answer.answer, citations: answer.citations };
});
const count = (list: typeof rows) => Object.fromEntries(
  ['target', 'honest', 'other', 'abstained', 'wrong'].map(o => [o, list.filter(r => r.outcome === o).length]));
const summary = {
  total: rows.length, ...count(rows),
  byLang: Object.fromEntries(['kk', 'ru', 'en'].map(lang => [lang, count(rows.filter(r => r.lang === lang))])),
};
console.log(JSON.stringify(summary));
if (args.includes('--show')) {
  for (const r of rows) console.log(`${r.qid} ${r.lang} ${r.outcome.padEnd(9)} ${r.question}\n    ${r.answer.slice(0, 260)}\n    ${r.citations.join(' ')}`);
}
const out = flag('--out');
if (out) writeFileSync(resolve(out), JSON.stringify({ summary, rows }, null, 1) + '\n');
