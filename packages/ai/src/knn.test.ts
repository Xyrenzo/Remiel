import assert from 'node:assert/strict';
import test from 'node:test';
import type { Embedder } from '@remiel/contracts/ai-runtime';
import { answerQuestions } from './index.ts';
import { createKnn, intentGates } from './intent.ts';
import { extraPrototypes, rejectPrototypes } from './prototypes.ts';
import type { AskKbPlace } from './types.ts';

const gate = { minScore: 0.6, minMargin: 0.1 };
const hoursPrototypes = new Set(['до скольких туда пускают']);
const fuelPrototypes = new Set(extraPrototypes.find(([intent]) => intent === 'nearest_fuel')![1]);

/** Three axes: fuel, hours, rejected. Other prototypes sit on a fourth axis no query uses. */
function stub(queries: Record<string, readonly number[]>, modelId = 'stub'): Embedder {
  return {
    modelId, dimensions: 5, load: async () => {}, dispose: async () => {},
    embed: async (texts, purpose) => texts.map(text => {
      const axis = fuelPrototypes.has(text) ? 0 : hoursPrototypes.has(text) ? 1 : rejectPrototypes.includes(text) ? 2 : 3;
      const values = purpose === 'query' ? queries[text] ?? [0, 0, 0, 0, 1] : [0, 1, 2, 3, 4].map(i => i === axis ? 1 : 0);
      const length = Math.hypot(...values);
      return Float32Array.from(values, value => value / length);
    }),
  };
}

test('a kNN intent needs the minimum score, the margin and a non-reject winner', async () => {
  const knn = createKnn(stub({
    clear: [0.9, 0.2, 0.1, 0, 0],
    close: [0.7, 0.65, 0.1, 0, 0],
    weak: [0.4, 0.1, 0, 0, 0.9],
    offTopic: [0.5, 0, 0.8, 0, 0],
  }), gate);
  assert.deepEqual(await knn('clear'), { intent: 'nearest_fuel', method: 'knn' });
  assert.equal(await knn('close'), undefined);
  assert.equal(await knn('weak'), undefined);
  assert.equal(await knn('offTopic'), undefined);
});

test('gated kNN answers a rephrased question, and only for a model with a gate', async () => {
  const station: AskKbPlace = {
    id: 'station-a', type: 'fuel_station', names: { ru: 'АЗС Альфа', kk: 'Альфа', en: 'Alpha' }, aliases: [],
    fields: { hours: {
      text: { en: 'Open from 08:00 to 20:00.' }, i18n: { en: { status: 'needs_review' } },
      basis: 'stated', source_ids: ['s'],
    } },
    sources: [{ id: 's', kind: 'osm', url: 'https://example.invalid/fixture' }],
  };
  const records = [{ qid: 'Q', lang: 'en' as const, question: 'Alpha zzz qqq' }];
  const queries = { 'zzz qqq': [0.1, 0.9, 0, 0, 0], 'Alpha zzz qqq': [0.1, 0.9, 0, 0, 0] };
  const [answered] = await answerQuestions(records, { places: [station], embedder: stub(queries), intentGate: gate });
  assert.deepEqual(answered?.citations, ['kb:place:station-a#hours']);
  const [ungated] = await answerQuestions(records, { places: [station], embedder: stub(queries) });
  assert.equal(ungated?.abstained, true);
  assert.deepEqual(Object.keys(intentGates).map(id => id.split('@')[0]), ['Xenova/bge-m3']);
});

const named = (id: string, ru: string, en: string, descriptionEn: string): AskKbPlace => ({
  id, type: 'natural_landmark', names: { ru, kk: ru, en }, aliases: [],
  fields: { description: {
    text: { ru: 'Отмечено на карте как ущелье.', kk: 'Картада шатқал.', en: descriptionEn },
    i18n: { ru: { status: 'needs_review' }, kk: { status: 'needs_review' }, en: { status: 'needs_review' } },
    basis: 'stated', source_ids: ['s'],
  } },
  sources: [{ id: 's', kind: 'osm', url: 'https://example.invalid/fixture' }],
});

test('a bare place name after the question is its subject, not a request to describe it', async () => {
  const places = [named('blue-bay', 'Голубая бухта', 'Blue Bay', 'Mapped as a bay.')];
  const results = await answerQuestions([
    { qid: 'A', question: 'Можно ли там искупаться? Голубая бухта' },
    { qid: 'B', question: 'Голубая бухта. Можно ли там искупаться?' },
    { qid: 'C', question: 'Голубая бухта?' },
    { qid: 'D', question: 'Что это за место? Голубая бухта' },
  ], { places });
  assert.deepEqual(results.map(({ abstained }) => abstained), [true, true, false, false]);
});

test('English "deep" does not pass as the Kazakh particle "деп"', async () => {
  const places = [named('say', 'Ыбыкты-Сай', 'Ybykty Say canyon', 'Mapped as a gorge (canyon).')];
  const results = await answerQuestions([
    { qid: 'A', question: 'How deep is Ybykty Say canyon?' },
    { qid: 'B', question: 'What kind of place is Ybykty Say canyon?' },
  ], { places });
  assert.deepEqual(results.map(({ abstained }) => abstained), [true, false]);
});

test('every intent prototype has a shipped BGE-M3 vector', async () => {
  const [modelId, bge] = Object.entries(intentGates)[0]!;
  const embedded: string[] = [];
  const knn = createKnn({
    modelId, dimensions: 1024, load: async () => {}, dispose: async () => {},
    embed: async (texts, purpose) => {
      // A cold `ask` on 4 CPUs cannot afford to embed prototypes; rebuild with research/ai-eval/build-intent-vectors.ts.
      if (purpose === 'passage') embedded.push(...texts);
      return texts.map(() => Float32Array.from({ length: 1024 }, (_, i) => i ? 0 : 1));
    },
  }, bge);
  await knn('question');
  assert.deepEqual(embedded, []);
});
