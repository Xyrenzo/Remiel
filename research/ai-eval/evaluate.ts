import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { calibrationKey, evaluateQuestions, type AnswerCalibration, type AskAblation, type AskQuestion, type AskTrace, type DenseIndex } from '@remiel/ai';
import { BGE_M3, E5_SMALL } from '@remiel/ai-runtime';
import { createNodeEmbedder, createNodeLlm } from '@remiel/ai-runtime/node';
import type { AiIntent } from '@remiel/contracts/ai-runtime';
import type { KbPlace } from '@remiel/contracts/kb';
import { mitigations, parse } from '@remiel/core';
import { parseJsonl } from '../../apps/cli/src/index.ts';
import { coreCalculator, type Sidecar } from './core-calculator.ts';

type Label = {
  qid: string;
  lang: 'kk' | 'ru' | 'en';
  graph?: string;
  should_abstain: boolean;
  citations_any?: string[];
  expected_intent?: AiIntent;
};

const { values } = parseArgs({ options: {
  split: { type: 'string' },
  frozen: { type: 'string' },
  variant: { type: 'string', default: 'B5' },
  embedder: { type: 'string', default: 'bge-m3' },
  llm: { type: 'string' },
  fit: { type: 'boolean' },
  calibration: { type: 'string' },
  data: { type: 'string', default: 'data' },
  models: { type: 'string' },
  out: { type: 'string', default: 'dist/ai-eval' },
} });
// `dev` is the former val split (tuned on); at its freeze commit it lived at data/qa_val.jsonl.
const split = values.split ?? (values.frozen ? 'dev' : 'train');
const variant = values.variant as AskAblation;
if (split !== 'train' && split !== 'dev') throw new Error('Expected --split train or dev');
if (!/^B[0-6]$/.test(variant)) throw new Error('Expected --variant B0 through B6');
if (values.fit && (split !== 'train' || !['B4', 'B6'].includes(variant))) {
  throw new Error('--fit requires --split train with B4 or B6');
}
if ((variant === 'B6') !== Boolean(values.llm)) throw new Error('B6 requires --llm qwen3 or qwen25');
const root = resolve(import.meta.dirname, '../..');
const data = resolve(values.data);
const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
const questionsPath = join(data, `qa_${split}.jsonl`);
const labelsPath = join(data, 'qa_labels', `${split}.gold.jsonl`);
const kbPath = join(data, 'kb', 'places.jsonl');
const jsonl = <T>(text: string): T[] => text.split(/\r?\n/u).filter(line => line.trim()).map(line => JSON.parse(line) as T);
const frozen = split === 'dev' ? values.frozen : undefined;
if (split === 'dev' && !frozen) throw new Error('Pass --frozen with the QA freeze commit for dev');
const hashes = {
  questions: sha256(readFileSync(questionsPath)),
  labels: sha256(readFileSync(labelsPath)),
  kb: sha256(readFileSync(kbPath)),
};
if (frozen && (hashes.questions !== sha256(git('show', `${frozen}:data/qa_val.jsonl`)) ||
    hashes.labels !== sha256(git('show', `${frozen}:data/qa_labels/val.gold.jsonl`)))) {
  throw new Error('Validation input bytes differ from the supplied QA freeze commit');
}
const questions = jsonl<AskQuestion>(readFileSync(questionsPath, 'utf8'));
const labels = jsonl<Label>(readFileSync(labelsPath, 'utf8'));
const labelById = new Map(labels.map(label => [label.qid, label]));
if (!questions.length || questions.length !== labels.length || labelById.size !== labels.length ||
    new Set(questions.map(q => q.qid)).size !== questions.length || questions.some(q => !labelById.has(q.qid))) {
  throw new Error('Questions and labels must have identical unique IDs');
}

const models = values.models ?? process.env.REMIEL_MODELS_DIR;
const embeddingOptions = {
  'bge-m3': [BGE_M3, 'Xenova/bge-m3'],
  'e5-small': [E5_SMALL, 'Xenova/multilingual-e5-small'],
} as const;
const modelName = ['B0', 'B1'].includes(variant) ? 'none' : values.embedder;
const embedding = embeddingOptions[modelName as keyof typeof embeddingOptions];
if (modelName !== 'none' && !embedding) throw new Error('Expected --embedder bge-m3, e5-small or none');
if (modelName === 'none' && ['B2', 'B3'].includes(variant)) throw new Error(`${variant} requires an embedder`);
const llmOptions = {
  qwen3: ['unsloth/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf', 'qwen3'],
  qwen25: ['Qwen/Qwen2.5-1.5B-Instruct-GGUF/qwen2.5-1.5b-instruct-q4_k_m.gguf', 'auto'],
} as const;
const llmOption = values.llm ? llmOptions[values.llm as keyof typeof llmOptions] : undefined;
if (values.llm && !llmOption) throw new Error('Expected --llm qwen3 or qwen25');
if ((embedding || llmOption) && !models) throw new Error('Set REMIEL_MODELS_DIR or pass --models');

const indexBytes = embedding ? readFileSync(join(data, 'kb', `dense_index.${modelName}.json`)) : undefined;
const denseIndex = indexBytes ? JSON.parse(indexBytes.toString('utf8')) as DenseIndex : undefined;
const calibration = values.calibration ? JSON.parse(readFileSync(values.calibration, 'utf8')) as AnswerCalibration : undefined;
const places = jsonl<KbPlace>(readFileSync(kbPath, 'utf8'));
const trips = ['train', 'val', 'val_context'].flatMap(s => {
  const file = join(data, `trips_${s}.jsonl`);
  return existsSync(file) ? parseJsonl(readFileSync(file, 'utf8')) : [];
});
const catalogueFile = join(data, 'mitigations.csv');
const catalogue = existsSync(catalogueFile) ? mitigations.parseMitigationsCsv(readFileSync(catalogueFile, 'utf8')) : [];
const groups = [...new Set(labels.map(label => label.graph ?? 'region'))].sort().map(name => {
  const file = name === 'synthetic' ? join(data, 'trips_graphs', 'synthetic.geojson') : join(data, 'geo', 'roads.geojson');
  const graph = existsSync(file) ? parse.parseGraph(JSON.parse(readFileSync(file, 'utf8'))) : null;
  return { name, file, graph, questions: questions.filter(q => (labelById.get(q.qid)!.graph ?? 'region') === name) };
});

const embedder = embedding && models ? createNodeEmbedder(embedding[0], join(models, embedding[1]), 4) : undefined;
const llm = values.llm && llmOption && models
  ? createNodeLlm({ modelId: values.llm, modelPath: join(models, llmOption[0]), chat: llmOption[1], threads: 4 })
  : undefined;
const errors: { component: string; message: string }[] = [];
const traces: AskTrace[] = [];
const sidecars = new Map<string, Sidecar>();
const answers = [];
const start = performance.now();
try {
  for (const group of groups) {
    answers.push(...await evaluateQuestions(group.questions, {
      places, denseIndex, embedder, llm, calibration,
      features: { 'ai.dense': Boolean(embedder), 'ai.llm': Boolean(llm) },
      calculate: coreCalculator({ places, graph: group.graph, trips, catalogue, competition: { missingPolicy: 'literal' } }, sidecars),
      onCalculation: answer => sidecars.set(answer.citation, answer.record),
      onTrace: trace => traces.push(trace),
      onRuntimeError: (component, error) => errors.push({ component, message: String(error) }),
    }, variant));
  }
} finally {
  await llm?.dispose();
  await embedder?.dispose();
}
const seconds = (performance.now() - start) / 1000;
const peakRss = process.resourceUsage().maxRSS * 1024;
const outputDir = resolve(values.out);
mkdirSync(outputDir, { recursive: true });
const prefix = join(outputDir, [split, variant, modelName, values.llm].filter(Boolean).join('.'));
const writeJsonl = (path: string, rows: Iterable<unknown>) =>
  writeFileSync(path, [...rows].map(row => JSON.stringify(row)).join('\n') + '\n');
const answersPath = prefix + '.answers.jsonl';
writeJsonl(answersPath, answers);
if (sidecars.size) writeJsonl(answersPath + '.calc.jsonl', sidecars.values());
else writeFileSync(answersPath + '.calc.jsonl', '');
writeJsonl(prefix + '.trace.jsonl', traces);

const metrics = JSON.parse(execFileSync(process.env.REMIEL_PYTHON ?? 'python', [
  join(import.meta.dirname, 'score.py'), questionsPath, labelsPath, kbPath, answersPath,
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
const matchesCitation = (actual: string, expected: string, qid: string) => actual === expected || actual === `${expected}:${qid}`;
function retrievalMetrics(language?: Label['lang']) {
  const relevant = traces.flatMap(trace => {
    const label = labelById.get(trace.qid)!;
    if (language && label.lang !== language) return [];
    const citations = (label.citations_any ?? []).filter(c => c.startsWith('kb:'));
    if (label.should_abstain || !citations.length) return [];
    const rank = trace.ranked.findIndex(hit => citations.includes(hit.citation));
    return [rank < 0 ? Infinity : rank + 1];
  });
  const n = relevant.length;
  return {
    questions: n,
    recall_at_1: n ? relevant.filter(rank => rank <= 1).length / n : null,
    recall_at_3: n ? relevant.filter(rank => rank <= 3).length / n : null,
    mrr: n ? relevant.reduce((sum, rank) => sum + 1 / rank, 0) / n : null,
  };
}
const report = {
  split, freeze_commit: frozen ? git('rev-parse', frozen).toString().trim() : null,
  git_sha: git('rev-parse', 'HEAD').toString().trim(),
  git_dirty: Boolean(git('status', '--porcelain').toString().trim()),
  hashes: { ...hashes, index: indexBytes ? sha256(indexBytes) : null,
    calibration: values.calibration ? sha256(readFileSync(values.calibration)) : null },
  variant, embedder: embedder?.modelId ?? null, llm: llm?.modelId ?? null,
  ranking: { overall: retrievalMetrics(), kk: retrievalMetrics('kk'), ru: retrievalMetrics('ru'), en: retrievalMetrics('en') },
  metrics,
  timing: { seconds, seconds_per_question: seconds / questions.length, peak_rss_bytes: peakRss,
    scope: 'Host evaluation with cold models and loaded graphs, including research traces and headless calculator calls.' },
  graphs: groups.map(group => ({ name: group.name, loaded: group.graph !== null })),
  llm_intents: Object.fromEntries(['classified', 'unknown', 'unavailable'].map(outcome =>
    [outcome, traces.filter(trace => trace.llmIntentOutcome === outcome).length])),
  llm_outcomes: Object.fromEntries(['accepted', 'unchanged', 'rejected', 'skipped', 'unavailable'].map(outcome =>
    [outcome, traces.filter(trace => trace.llmOutcome === outcome).length])),
  errors,
};
writeFileSync(prefix + '.json', JSON.stringify(report, null, 2) + '\n');
if (values.fit) {
  const samples: Record<string, { correct: number; total: number }> = {};
  for (const trace of traces) {
    const label = labelById.get(trace.qid)!;
    const expected = label.citations_any ?? [];
    if (!expected.length && !label.should_abstain) continue;
    const unique = new Map<string, boolean>();
    for (const { citation, signals } of trace.candidates) {
      const key = calibrationKey(signals);
      const correct = !label.should_abstain && expected.some(wanted => matchesCitation(citation, wanted, trace.qid));
      // Each question contributes at most one observation per bucket.
      // Every rendered candidate in that bucket must have the expected citation.
      unique.set(key, (unique.get(key) ?? true) && correct);
    }
    for (const [key, correct] of unique) {
      const counts = samples[key] ??= { correct: 0, total: 0 };
      counts.total++;
      counts.correct += Number(correct);
    }
  }
  writeFileSync(prefix + '.calibration.json', JSON.stringify({ samples, split, hashes }, null, 2) + '\n');
}
console.log(JSON.stringify({ path: prefix + '.json', metrics: report.metrics.overall, seconds, peakRss, errors }));
if (errors.some(error => error.component === 'dense') || (llm && errors.some(error => error.component === 'llm'))) process.exitCode = 1;
