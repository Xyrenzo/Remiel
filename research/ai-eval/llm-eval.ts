/**
 * Offline LLM study at 4 threads. Nothing here changes the product pipeline.
 *   node research/ai-eval/llm-eval.ts --llm qwen3|qwen25 --task intent|paraphrase [--models DIR] [--limit N] [--out FILE]
 * intent:     LLM intent fallback on the dev held-out items that reach it (the keyword lexicon found nothing).
 * paraphrase: free rewriting of verified train answers, with a mechanical grounding screen.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createNodeLlm } from '@remiel/ai-runtime/node';
import type { AiLanguage } from '@remiel/contracts/ai-runtime';
import { answerQuestions, type AskKbPlace, type AskQuestion } from '@remiel/ai';
import { buildGazetteer } from '../../packages/ai/src/gazetteer.ts';
import { classifyWithLlm, lexiconIntents } from '../../packages/ai/src/intent.ts';
import { stem, tokens } from '../../packages/ai/src/normalize.ts';

const { values } = parseArgs({ options: {
  llm: { type: 'string' }, task: { type: 'string' }, models: { type: 'string' },
  limit: { type: 'string' }, out: { type: 'string' },
} });
const options = {
  qwen3: ['Qwen/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf', 'qwen3'],
  qwen25: ['Qwen/Qwen2.5-1.5B-Instruct-GGUF/qwen2.5-1.5b-instruct-q4_k_m.gguf', 'auto'],
} as const;
const selected = options[values.llm as keyof typeof options];
const models = values.models ?? process.env['REMIEL_MODELS_DIR'];
if (!selected || !models || (values.task !== 'intent' && values.task !== 'paraphrase')) {
  throw new Error('Expected --llm qwen3|qwen25 --task intent|paraphrase and a models directory');
}
const root = resolve(import.meta.dirname, '../..');
const jsonl = <T>(path: string) => readFileSync(join(root, path), 'utf8').split(/\r?\n/u)
  .filter(line => line.trim()).map(line => JSON.parse(line) as T);
const places = jsonl<AskKbPlace>('data/kb/places.jsonl');
const byId = new Map(places.map(place => [place.id, place]));
const llm = createNodeLlm({ modelId: values.llm!, modelPath: join(models, selected[0]), chat: selected[1], threads: 4 });
const loadStart = performance.now();
await llm.load();
const loadSeconds = (performance.now() - loadStart) / 1000;
const limit = values.limit ? Number(values.limit) : Infinity;
const rows: Record<string, unknown>[] = [];
const times: number[] = [];
async function timed<T>(work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try { return await work(); } finally { times.push((performance.now() - start) / 1000); }
}

if (values.task === 'intent') {
  type Item = [intent: string, lang: AiLanguage, text: string, placeId?: string];
  const { items } = JSON.parse(readFileSync(join(import.meta.dirname, 'heldout', 'dev.json'), 'utf8')) as { items: Item[] };
  const link = buildGazetteer(places);
  for (const [gold, lang, template, placeId] of items) {
    if (rows.length >= limit) break;
    const text = placeId ? template.replaceAll('{p}', byId.get(placeId)!.names[lang]!) : template;
    let masked = text;
    for (const { span, method } of [...link(text).matches].reverse()) {
      if (span && method !== 'fuzzy') masked = masked.slice(0, span[0]) + ' '.repeat(span[1] - span[0]) + masked.slice(span[1]);
    }
    if (lexiconIntents(masked).length) continue;
    const result = await timed(() => classifyWithLlm(llm, text, AbortSignal.timeout(60_000)));
    rows.push({ gold, lang, predicted: result?.intent ?? 'unknown', text });
  }
} else {
  const questions = jsonl<AskQuestion>('data/qa_train.jsonl');
  const verified = (await answerQuestions(questions, { places })).map((answer, i) => ({ answer, question: questions[i]! }))
    .filter(({ answer }) => !answer.abstained && answer.citations.every(c => c.startsWith('kb:')));
  const language = { kk: 'Kazakh', ru: 'Russian', en: 'English' } as const;
  const numbers = (text: string) => new Set((text.match(/\d+(?:[.,]\d+)?/gu) ?? []).map(n => n.replace(',', '.')));
  const content = (text: string) => tokens(text).filter(t => t.key.length >= 4).map(t => ({ raw: t.raw, root: stem(t.key).slice(0, 5) }));
  // Spread the sample across languages.
  const sample = ['ru', 'en', 'kk'].flatMap(lang => verified.filter(v => v.answer.lang === lang)
    .slice(0, Number.isFinite(limit) ? Math.ceil(limit / 3) : undefined));
  for (const { answer, question } of sample) {
    const source = answer.answer;
    let output = '';
    let failure: string | undefined;
    try {
      output = (await timed(() => llm.complete({
        systemPrompt: `Rewrite the verified answer so that it directly answers the question, in ${language[answer.lang]}. ` +
          'Use only facts stated in the verified answer. Keep every name and number. Add nothing.',
        prompt: `Question: ${question.question}\nVerified answer: ${source}`,
        grammar: 'root ::= [^\\n]+', maxTokens: 200, signal: AbortSignal.timeout(60_000),
      }))).trim();
    } catch (error) {
      failure = String(error);
    }
    const allowed = numbers(`${source} ${question.question}`);
    const addedNumbers = [...numbers(output)].filter(n => !allowed.has(n));
    const lostNumbers = [...numbers(source)].filter(n => !numbers(output).has(n));
    const known = new Set(content(`${source} ${question.question}`).map(w => w.root));
    const novelWords = content(output).filter(w => !known.has(w.root)).map(w => w.raw);
    const kept = new Set(content(output).map(w => w.root));
    const sourceWords = content(source);
    const coverage = sourceWords.filter(w => kept.has(w.root)).length / Math.max(1, sourceWords.length);
    rows.push({
      qid: answer.qid, lang: answer.lang, source, output, failure, addedNumbers, lostNumbers, novelWords,
      coverage: +coverage.toFixed(2), unchanged: output === source,
      // Mechanical screen only: it cannot see negations, swapped relations or grammar errors.
      passes: !failure && !!output && !addedNumbers.length && !lostNumbers.length && !novelWords.length && coverage >= 0.8,
    });
  }
}
await llm.dispose();

const sorted = [...times].sort((a, b) => a - b);
const at = (share: number) => sorted.length ? +sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!.toFixed(2) : null;
const summary: Record<string, unknown> = {
  llm: values.llm, task: values.task, threads: 4, loadSeconds: +loadSeconds.toFixed(1),
  calls: times.length, secondsMedian: at(0.5), secondsP90: at(0.9), secondsMax: at(1),
  peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
};
if (values.task === 'intent') {
  const positives = rows.filter(r => r['gold'] !== 'none');
  const negatives = rows.filter(r => r['gold'] === 'none');
  Object.assign(summary, {
    positives: positives.length, correct: positives.filter(r => r['predicted'] === r['gold']).length,
    wrongIntent: positives.filter(r => r['predicted'] !== r['gold'] && r['predicted'] !== 'unknown').length,
    negatives: negatives.length, negativesRejected: negatives.filter(r => r['predicted'] === 'unknown').length,
  });
} else {
  for (const lang of ['kk', 'ru', 'en']) {
    const group = rows.filter(r => r['lang'] === lang);
    summary[lang] = {
      n: group.length, passesScreen: group.filter(r => r['passes']).length,
      unchanged: group.filter(r => r['unchanged']).length,
      withNovelWords: group.filter(r => (r['novelWords'] as string[]).length).length,
      changedNumbers: group.filter(r => (r['addedNumbers'] as string[]).length || (r['lostNumbers'] as string[]).length).length,
    };
  }
}
if (values.out) writeFileSync(values.out, JSON.stringify({ summary, rows }, null, 1) + '\n');
console.log(JSON.stringify(summary));
