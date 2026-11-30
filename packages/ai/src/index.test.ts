import assert from 'node:assert/strict';
import test from 'node:test';
import type { Embedder, LlmRuntime } from '@remiel/contracts/ai-runtime';
import { answerQuestions, buildDenseIndex, buildIntentIndex, calibrationKey, detectLanguage, evaluateQuestions } from './index.ts';
import { acceptEvidence } from './evidence.ts';
import type { AskCalculationResult, AskKbField, AskKbPlace } from './types.ts';

const official = [{ id: 'site', kind: 'official', url: 'https://example.invalid/fixture' }];
const localized = (ru: string, kk: string, en: string): AskKbField => ({
  text: { ru, kk, en },
  i18n: {
    ru: { status: 'needs_review' }, kk: { status: 'machine_translated' }, en: { status: 'machine_translated' },
  },
  basis: 'stated', source_ids: ['site'],
});
const place: AskKbPlace = {
  id: 'test-site', type: 'sacred_site',
  names: { ru: 'Тест-Ата', kk: 'Тест-Ата', en: 'Test-Ata' }, aliases: ['Test Ata'],
  fields: { rules: localized('Требуется закрытая одежда.', 'Жабық киім қажет.', 'Covered clothing is required.') },
  sources: official, graph: { node_id: 'C' },
};
const station: AskKbPlace = {
  id: 'station-a', type: 'fuel_station',
  names: { ru: 'АЗС A', kk: 'Бекет A', en: 'Station A' }, aliases: [],
  fields: { fuel: localized('Дизель.', 'Дизель.', 'Diesel.') },
  sources: official,
};
const records = [
  { qid: 'Q1', question: 'What are the visiting rules at Тест-Ата and what is the entry fee?' },
  { qid: 'Q2', question: 'Сколько стоит вход в Тест-Ату?' },
  { qid: 'Q3', lang: 'kk' as const, question: 'What are the rules at Test Ata?' },
  { qid: 'Q4', question: 'Can I take photos at Test Ata?' },
  { qid: 'Q5', question: 'What is the phone number for Test Ata?' },
  { qid: 'Q6', question: '' },
];

test('fills the requested language, cites only the matching field and names missing parts', async () => {
  const results = await answerQuestions(records, { places: [place] });
  assert.deepEqual(results.map(({ abstained }) => abstained), [false, true, false, true, true, true]);
  assert.deepEqual(results[0]?.citations, ['kb:place:test-site#rules']);
  assert.match(results[0]!.answer, /Covered clothing.*pricing information/);
  assert.match(results[1]!.answer, /стоимость/);
  assert.match(results[2]!.answer, /Жабық киім/);
  assert.equal(results[2]?.lang, 'kk');
  assert.match(results[3]!.answer, /visiting rules/);
  assert.deepEqual(results[4]?.citations, []);
  assert.equal(results[5]?.warnings[0]?.code, 'missing_question');
});

test('keeps location mention language out of language detection', async () => {
  assert.equal(detectLanguage('Where is Бекет-Ата?'), 'en');
  assert.equal(detectLanguage('bozjyrada baılanys bar ma'), 'kk');
  assert.equal(detectLanguage('Где Бекет-Ата?'), 'ru');
  const [answer] = await answerQuestions([{ qid: 'Q', question: 'What rules apply at Test Ata?' }], {
    places: [place, { ...place, id: 'other-site' }],
  });
  assert.equal(answer?.abstained, true);
  assert.deepEqual(answer?.missing, ['place']);
});

test('replies with the CORE calc facts and emits matching sidecar records', async () => {
  const sunset: AskCalculationResult = {
    citation: 'calc:T-001#route',
    facts: {
      intent: 'sunset_eta', arrival_at: '2026-11-28T16:00:00+05:00', sunset_at: '2026-11-28T17:00:00+05:00', margin_min: 60,
    },
    record: { ref: 'calc:T-001#route', values: {} },
  };
  const fuel: AskCalculationResult = {
    citation: 'calc:Q-002#nearest_fuel',
    facts: { intent: 'nearest_fuel', place_id: station.id, distance_km: 12.3 },
    record: { ref: 'calc:Q-002#nearest_fuel', values: {} },
  };
  const refs: string[] = [];
  const answers = await answerQuestions([
    { qid: 'Q-001', lang: 'ru', question: 'Успею ли до заката?', context: { trip_id: 'T-001', node: 'A', target: 'C' } },
    { qid: 'Q-002', lang: 'en', question: 'Where is the nearest gas station?', context: { node: 'A' } },
  ], {
    places: [station],
    calculate: ({ intent }) => intent === 'sunset_eta' ? sunset : fuel,
    onCalculation: ({ citation }) => refs.push(citation),
  });
  assert.match(answers[0]!.answer, /16:00.*17:00.*60 мин/);
  assert.match(answers[1]!.answer, /Station A, 12.3 km/);
  assert.deepEqual(answers[1]?.citations, ['calc:Q-002#nearest_fuel', 'kb:place:station-a#fuel']);
  assert.deepEqual(refs, ['calc:T-001#route', 'calc:Q-002#nearest_fuel']);
});

test('rejects a sidecar that cannot resolve the answer citation', async () => {
  const [answer] = await answerQuestions([{ qid: 'Q', question: 'What is the trip risk?' }], {
    calculate: () => ({
      citation: 'calc:Q#risk', facts: { intent: 'trip_risk', risk: 'green' },
      record: { ref: 'calc:OTHER#risk', values: {} },
    }),
  });
  assert.equal(answer?.abstained, true);
  assert.deepEqual(answer?.citations, []);
});

test('accepts the CORE collision suffix only for the current question', async () => {
  const question = { qid: 'Q-002', question: 'Will I arrive before sunset?', context: { trip_id: 'T-001' } };
  const calculate = (ref: `calc:${string}#${string}`) => () => ({
    citation: ref,
    facts: { intent: 'sunset_eta', arrival_at: '2026-11-28T16:00:00+05:00', sunset_at: '2026-11-28T17:00:00+05:00', margin_min: 60 },
    record: { ref, values: { margin_min: 60 } },
  } as const);
  const [valid] = await answerQuestions([question], { calculate: calculate('calc:T-001#route:Q-002') });
  assert.deepEqual(valid?.citations, ['calc:T-001#route:Q-002']);
  const [invalid] = await answerQuestions([question], { calculate: calculate('calc:T-001#route:Q-003') });
  assert.equal(invalid?.abstained, true);
});

test('calibration is strictly above the break-even threshold, with evidence required', async () => {
  const signs = { intent: 'lexicon', entity: 'exact', evidence: 'kb' } as const;
  const key = calibrationKey(signs);
  assert.equal(acceptEvidence(signs, { samples: { [key]: { correct: 1, total: 1 } } }), false);
  assert.equal(acceptEvidence(signs, { samples: { [key]: { correct: 2, total: 2 } } }), true);
  const [answer] = await answerQuestions([{ qid: 'Q', question: 'What is the price at Test Ata?' }], {
    places: [place], calibration: { samples: { [key]: { correct: 1000, total: 1000 } } },
  });
  assert.equal(answer?.abstained, true);
});

test('competition ignores experimental flags and refuses model-generated unsupported claims', async () => {
  let calls = 0;
  const llm: LlmRuntime = {
    modelId: 'fixture',
    async load() {},
    async complete() { calls++; return '"Take a route 999 km to an invented clinic."'; },
    async abort() {},
    async dispose() {},
  };
  const question = { qid: 'Q', question: 'Where is the nearest fuel and what are the rules at Test Ata?' };
  const options = {
    places: [place, station], llm, features: { 'ai.llm': true },
    calculate: () => ({
      citation: 'calc:Q#nearest_fuel', facts: { intent: 'nearest_fuel', place_id: station.id, distance_km: 3 },
      record: { ref: 'calc:Q#nearest_fuel', values: {} },
    } as const),
  };
  const expected = await answerQuestions([question], options);
  assert.equal(calls, 0);
  const experiment = await answerQuestions([question], { ...options, mode: 'experiment' });
  assert.equal(calls, 1);
  assert.deepEqual(experiment, expected);
});

test('hybrid ablation uses both independent rankings and rejects a stale index', async () => {
  let passageCalls = 0;
  let queryCalls = 0;
  const embedder: Embedder = {
    modelId: 'fixture', dimensions: 2,
    async embed(texts, purpose) {
      if (purpose === 'passage') passageCalls++;
      else queryCalls++;
      return texts.map(() => Float32Array.of(1, 0));
    },
    async load() {},
    async dispose() {},
  };
  const places = [place];
  const denseIndex = { ...await buildDenseIndex(places, embedder), intents: await buildIntentIndex(embedder) };
  const offlineCalls = passageCalls;
  const question = { qid: 'Q', question: 'Tell me the rules at Test Ata?' };
  await evaluateQuestions([question], {
    places, embedder, denseIndex,
    onTrace: trace => assert.ok(trace.ranked.some(hit => hit.lexicalRank === 1 && hit.denseRank === 1)),
  }, 'B3');
  let failed = false;
  await evaluateQuestions([question], {
    places, embedder, denseIndex: { ...denseIndex, modelId: 'stale' },
    onRuntimeError: () => { failed = true; },
    onTrace: trace => assert.ok(trace.ranked.every(hit => hit.denseRank === undefined)),
  }, 'B3');
  assert.equal(failed, true);
  await evaluateQuestions([{ qid: 'Q2', question: 'Unfamiliar wording?' }], { places, embedder, denseIndex }, 'B5');
  assert.ok(queryCalls > 1);
  assert.equal(passageCalls, offlineCalls);
  const before = queryCalls;
  await evaluateQuestions([question], { places, embedder }, 'B3');
  assert.equal(queryCalls, before);
  assert.equal(passageCalls, offlineCalls);
});

const sources = [{ id: 'site', kind: 'osm', url: 'https://example.invalid/osm' }];
const village: AskKbPlace = {
  id: 'np-senek', type: 'settlement', names: { ru: 'Сенек', kk: 'Сенек', en: 'Senek' }, aliases: [],
  fields: { description: localized(
    'Населённый пункт. Население по OSM: 1668.', 'Елді мекен. OSM-дегі халық саны: 1668.', 'A settlement. Population per OSM: 1668.',
  ) },
  sources,
};
const gorge: AskKbPlace = {
  id: 'test-gorge', type: 'natural_landmark',
  names: { ru: 'Ущелье Тамшалы', kk: 'Тамшалы шатқалы', en: 'Tamshaly gorge' }, aliases: [],
  fields: { description: localized('Отмечено как ущелье.', 'Шатқал ретінде белгіленген.', 'Mapped as a gorge.') },
  sources,
};

test('answers identification questions from the description in all three languages', async () => {
  const questions = [
    'How many people does OSM list for Senek?', 'Сколько жителей Сенека указано в OSM?', 'Сенек ауылының халқы OSM-де қанша?',
    'What is Tamshaly mapped as?', 'Тамшалы это ущелье?', 'Тамшалы картада не деп белгіленген?',
  ];
  const answers = await answerQuestions(questions.map((question, i) => ({ qid: `D${i}`, question })), { places: [village, gorge] });
  assert.deepEqual(answers.map(answer => answer.citations), [
    ...Array(3).fill(['kb:place:np-senek#description']), ...Array(3).fill(['kb:place:test-gorge#description']),
  ]);
});

test('does not answer other questions about a place with its description', async () => {
  const questions = [
    'What is the weather in Senek?', 'What is on the menu in Senek?', 'How many people visited Senek yesterday?',
    'What is the area of Senek?', 'How high is Tamshaly?', 'Кто построил Сенек?', 'Сенек әкімі кім?', 'What is Senek like right now?',
  ];
  const answers = await answerQuestions(questions.map((question, i) => ({ qid: `A${i}`, question })), { places: [village, gorge] });
  assert.deepEqual(answers.filter(answer => !answer.abstained).map(answer => answer.answer), []);
});

test('static fields do not answer live or price questions', async () => {
  const questions = [
    'What fuel does Station A sell?', 'Is there diesel at Station A right now?', 'Есть ли дизель на АЗС A сегодня?',
    'How much does diesel cost at Station A?',
  ];
  const answers = await answerQuestions(questions.map((question, i) => ({ qid: `F${i}`, question })), { places: [station] });
  assert.deepEqual(answers.map(answer => answer.abstained), [false, true, true, true]);
});

test('recognises colloquial and transliterated calculation questions', async () => {
  const seen: string[] = [];
  const questions = [
    'канша км калды', 'qansha km qaldy', 'Сколько еще ехать?', 'How much further is it?',
    'Приедем засветло?', 'Where is the closest place to refuel?', 'Где ближайшая бензоколонка?', 'Жақын жерде су бар ма?',
  ];
  await answerQuestions(questions.map((question, i) => ({ qid: `C${i}`, question, context: { node: 'A', target: 'C' } })), {
    places: [], calculate: ({ intent }) => { seen.push(intent); return null; },
  });
  assert.deepEqual(seen, [
    'route_howto', 'route_howto', 'route_howto', 'route_howto',
    'sunset_eta', 'nearest_fuel', 'nearest_fuel', 'nearest_water',
  ]);
});
