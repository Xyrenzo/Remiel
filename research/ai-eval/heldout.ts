/**
 * Held-out rephrasings through the real ask pipeline (competition mode).
 *   node research/ai-eval/heldout.ts --set dev --embedder none|bge-m3|e5-small [--models DIR] [--show]
 * The calculator is a stub that always succeeds, so a wrong calculation intent shows up as a -2.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { answerQuestions, type AskCalculator, type AskKbPlace, type AskTrace, type DenseIndex } from '@remiel/ai';
import { BGE_M3, E5_SMALL } from '@remiel/ai-runtime';
import { createNodeEmbedder } from '@remiel/ai-runtime/node';
import type { AiLanguage } from '@remiel/contracts/ai-runtime';

const { values } = parseArgs({ options: {
  set: { type: 'string', default: 'dev' }, embedder: { type: 'string', default: 'none' },
  models: { type: 'string' }, show: { type: 'boolean' }, gate: { type: 'string' },
} });
// --gate minScore:minMargin overrides the shipped gate (needed to try a model that ships without one).
const [minScore, minMargin] = values.gate?.split(':').map(Number) ?? [];
const root = resolve(import.meta.dirname, '../..');
const places = readFileSync(join(root, 'data/kb/places.jsonl'), 'utf8').split(/\r?\n/u)
  .filter(line => line.trim()).map(line => JSON.parse(line) as AskKbPlace);
const byId = new Map(places.map(place => [place.id, place]));
type Item = [intent: string, lang: AiLanguage, text: string, placeId?: string];
const { items } = JSON.parse(readFileSync(join(import.meta.dirname, 'heldout', `${values.set}.json`), 'utf8')) as { items: Item[] };

const calcPart: Record<string, string> = {
  sunset_eta: 'route', route_howto: 'route', trip_risk: 'risk',
  nearest_fuel: 'nearest_fuel', nearest_water: 'nearest_water', nearest_medical: 'nearest_medical',
};
const nearestType: Record<string, string> = { nearest_fuel: 'fuel_station', nearest_water: 'water_source', nearest_medical: 'medical_facility' };
const calculate: AskCalculator = ({ intent, question }) => {
  const citation = `calc:${question.qid}#${calcPart[intent]}` as const;
  const record = { ref: citation, values: {} };
  const at = '2026-11-29T10:00:00+05:00';
  if (intent === 'sunset_eta') return { citation, record, facts: { intent, arrival_at: at, sunset_at: '2026-11-29T18:00:00+05:00', margin_min: 480 } };
  if (intent === 'route_howto') return { citation, record, facts: { intent, distance_km: 10, drive_min: 12 } };
  if (intent === 'trip_risk') return { citation, record, facts: { intent, risk: 'yellow' } };
  const field = intent.slice('nearest_'.length);
  const place = places.find(p => p.type === nearestType[intent] && (p.fields[field] ?? p.fields['description']));
  return place ? { citation, record, facts: { intent, place_id: place.id, distance_km: 5 } } : null;
};

const modelRoot = values.models ?? process.env['REMIEL_MODELS_DIR'];
const choice = { 'bge-m3': [BGE_M3, 'Xenova/bge-m3'], 'e5-small': [E5_SMALL, 'Xenova/multilingual-e5-small'] } as const;
const selected = choice[values.embedder as keyof typeof choice];
if (!selected && values.embedder !== 'none') throw new Error('Expected --embedder none, bge-m3 or e5-small');
if (selected && !modelRoot) throw new Error('Set REMIEL_MODELS_DIR or pass --models');
const embedder = selected ? createNodeEmbedder(selected[0], join(modelRoot!, selected[1]), 4) : undefined;
const denseIndex = embedder ?
  JSON.parse(readFileSync(join(root, `data/kb/dense_index.${values.embedder}.json`), 'utf8')) as DenseIndex : undefined;

const questions = items.map(([intent, lang, text, placeId], index) => {
  const name = placeId ? byId.get(placeId)?.names[lang] : undefined;
  if (placeId && !name) throw new Error(`Unknown place ${placeId}`);
  return { qid: `H${index}`, lang, question: name ? text.replaceAll('{p}', name) : text, context: { node: 'a', target: 'b' }, intent, placeId };
});
const traces = new Map<string, AskTrace>();
const errors: string[] = [];
const started = performance.now();
const answers = await answerQuestions(questions, {
  places, calculate, embedder, denseIndex, mode: 'competition',
  features: { 'ai.dense': Boolean(embedder) },
  ...(values.gate ? { intentGate: { minScore: minScore!, minMargin: minMargin! } } : {}),
  onTrace: trace => traces.set(trace.qid, trace),
  onRuntimeError: (component, error) => errors.push(`${component}: ${String(error)}`),
});
const seconds = (performance.now() - started) / 1000;
await embedder?.dispose();

const tally: Record<string, { n: number; plus1: number; zero: number; minus2: number }> = {};
for (const [index, question] of questions.entries()) {
  const answer = answers[index]!;
  const { intent, placeId } = question;
  const part = calcPart[intent];
  const field = placeId ? byId.get(placeId)!.fields[intent] : undefined;
  const expected = part ? `calc:${question.qid}#${part}` : field ? `kb:place:${placeId}#${intent}` : undefined;
  let score: 1 | 0 | -2;
  if (!expected) score = answer.abstained ? 1 : -2;
  else if (answer.abstained) score = 0;
  else {
    const others = answer.citations.filter(c => c !== expected && !(part?.startsWith('nearest_') && c.startsWith('kb:')));
    score = answer.citations.includes(expected) && !others.length ? 1 : -2;
  }
  for (const key of ['all', question.lang, expected ? 'answerable' : 'should_abstain']) {
    const row = tally[key] ??= { n: 0, plus1: 0, zero: 0, minus2: 0 };
    row.n++;
    row[score === 1 ? 'plus1' : score === 0 ? 'zero' : 'minus2']++;
  }
  if (values.show && score !== 1) {
    const intents = traces.get(question.qid)?.intents.map(i => `${i.intent}/${i.method}`).join(',') ?? '';
    console.log(`${score} ${intent} [${intents}] ${question.question} -> ${answer.citations.join(' ') || 'abstain'}`);
  }
}
console.log(JSON.stringify({ set: values.set, embedder: values.embedder, gate: values.gate ?? 'shipped', tally, seconds: +seconds.toFixed(2), errors: errors.slice(0, 3) }));
