// Route questions that name their ends, through `ask` itself: the real KB names on a small synthetic road graph.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { rephraseOnline } from '@remiel/ai/online-llm';
import { parse } from '@remiel/core';
import { answerAll } from '../src/ask.ts';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const places = readFileSync(join(ROOT, 'data', 'kb', 'places.jsonl'), 'utf8')
  .split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as { id: string; graph?: { node_id: string | null } });
const node = (id: string) => places.find(place => place.id === id)!.graph!.node_id!;

const AKTAU = node('np-aktau');
const SHETPE = node('np-shetpe');
const BOZZHYRA = node('bozzhyra');
const BEKET = node('beket-ata');
const SHERKALA = node('sherkala');
/** The traveller's position from the bug report; no named place is there. */
const HERE = '304202437';
/** A trip point a few hundred metres from Beket-Ata. */
const BESIDE_BEKET = 'beside-beket';

type Road = [from: string, to: string, km: number, lon: number];
const roads: Road[] = [
  [AKTAU, HERE, 120, 51.9], [HERE, BOZZHYRA, 150, 53.0], [HERE, BEKET, 180, 53.4], [HERE, SHETPE, 60, 52.1],
  [SHETPE, SHERKALA, 20, 52.2], [BEKET, BESIDE_BEKET, 0.3, 53.401],
];
const at = new Map<string, number>([[AKTAU, 51.2], ...roads.map(([, to, , lon]) => [to, lon] as const)]);
const graph = parse.parseGraph({
  type: 'FeatureCollection',
  features: roads.flatMap(([from, to, km]) => [[from, to], [to, from]].map(([a, b]) => ({
    type: 'Feature',
    properties: {
      id: `${a}-${b}`, from: a, to: b, length_km: km, surface: 'asphalt', offroad: false, requires_4wd: false,
      no_coverage: false, sor: false, open_terrain: false, restricted: false,
    },
    geometry: { type: 'LineString', coordinates: [[at.get(a!)!, 43.6], [at.get(b!)!, 43.6]] },
  }))),
});

type Context = Record<string, string>;
async function ask(lang: 'kk' | 'ru' | 'en', question: string, context: Context = { node: HERE }) {
  const { answers, calc } = await answerAll({
    questions: [{ ok: true, line: 1, value: { qid: 'q', lang, question, context } }],
    trips: [], graph, places, features: {} as never, competition: {} as never, catalogue: [], root: ROOT,
  });
  const values = (calc[0] as { values?: Record<string, unknown> } | undefined)?.values;
  return { ...answers[0]!, values };
}

type Lang = 'kk' | 'ru' | 'en';
const noDestination: Record<Lang, RegExp> = {
  ru: /пункт назначения маршрута \(назовите/u, kk: /межелі пункті/u, en: /the destination of the route \(name/u,
};

async function routes(cases: readonly (readonly [Lang, string])[], from: string, to: string, title: Record<Lang, string>) {
  for (const [lang, question] of cases) {
    const answer = await ask(lang, question);
    assert.equal(answer.abstained, false, `${question}: ${answer.answer}`);
    assert.deepEqual([answer.values?.['from'], answer.values?.['to']], [from, to], question);
    assert.ok(answer.answer.startsWith(`${title[lang]}. `), `${question}: ${answer.answer}`);
    assert.deepEqual(answer.citations, ['calc:q#route'], question);
  }
}

async function refuses(cases: readonly (readonly [Lang, string, Context?])[], wording?: Record<Lang, RegExp>) {
  for (const [lang, question, context] of cases) {
    const answer = await ask(lang, question, context);
    assert.equal(answer.abstained, true, `${question}: ${answer.answer}`);
    assert.equal(answer.values, undefined, question);
    assert.doesNotMatch(answer.answer, /\d/u, question);
    if (wording) assert.match(answer.answer, wording[lang], question);
  }
}

test('one name spelled right, the other by ear: the route goes to the place after "to"', async () => {
  await routes([
    ['ru', 'из Актау в Бочиру сколько ехать'],
    ['ru', 'из Актау в Боджиру сколько ехать'],
    ['ru', 'как доехать в Бочиру из Актау'],
    ['ru', 'от Актау до Боджиры сколько км'],
    ['ru', 'из Актау в Бозжыру сколько ехать'],
    ['ru', 'расстояние между Актау и Бочирой'],
    ['ru', 'Актау Бочира сколько ехать'],
    ['ru', 'Мы в Актау, сколько ехать до Бочиры'],
    ['ru', 'Из Актау в Бочиру. Сколько ехать?'],
    ['ru', 'сколько ехать из города Актау до урочища Бозжыра'],
    ['kk', 'Ақтаудан Бочираға қанша уақыт жүреміз'],
    ['kk', 'Ақтаудан Боджираға дейін неше шақырым'],
    ['kk', 'Бочираға Ақтаудан қанша шақырым'],
    ['kk', 'Ақтау мен Бозжыра арасы қанша шақырым'],
    ['en', 'how long is the drive from Aktau to Bochira'],
    ['en', 'from Aktau, how long to drive to Bochira?'],
    ['en', 'how far is Bozzhyra from Aktau'],
  ], AKTAU, BOZZHYRA, { ru: 'Актау → Бозжыра', kk: 'Ақтау → Бозжыра', en: 'Aktau → Bozzhyra' });

  await routes([
    ['ru', 'из Актау до Бикет ата сколько ехать'],
    ['kk', 'Ақтаудан Бикет атаға қалай барамыз'],
    ['en', 'how do I get from Aktau to Beket Ata'],
  ], AKTAU, BEKET, { ru: 'Актау → Бекет-Ата', kk: 'Ақтау → Бекет-Ата', en: 'Aktau → Beket-Ata' });
});

test('both names by ear, and the reverse direction', async () => {
  await routes([['ru', 'из Бикет ата в Бочиру сколько ехать']], BEKET, BOZZHYRA,
    { ru: 'Бекет-Ата → Бозжыра', kk: '', en: '' });
  await routes([['ru', 'из Бочиры в Актау сколько ехать']], BOZZHYRA, AKTAU,
    { ru: 'Бозжыра → Актау', kk: '', en: '' });
});

test('the answer shows the whole drive in minutes and in hours, and the record backs every figure', async () => {
  const wording: Record<Lang, RegExp> = {
    ru: /270 км, время в пути — (\d+) мин \(около (\d+) ч (\d+) мин\)/u,
    kk: /270 км, жол уақыты — (\d+) мин \(шамамен (\d+) сағ (\d+) мин\)/u,
    en: /270 km and the driving time is (\d+) min \(about (\d+) h (\d+) min\)/u,
  };
  const questions: Record<Lang, string> = {
    ru: 'из Актау в Бочиру сколько ехать', kk: 'Ақтаудан Бочираға қанша шақырым',
    en: 'how long is the drive from Aktau to Bochira',
  };
  for (const lang of ['ru', 'kk', 'en'] as const) {
    const answer = await ask(lang, questions[lang]);
    const found = wording[lang].exec(answer.answer);
    assert.ok(found, answer.answer);
    const [total, hours, minutes] = found.slice(1).map(Number);
    assert.equal(hours! * 60 + minutes!, total);
    assert.deepEqual([answer.values?.['drive_min'], answer.values?.['drive_h'], answer.values?.['drive_h_min']],
      [total, hours, minutes]);
    assert.equal((answer.values?.['to_name'] as Record<string, string>)[lang]!.length > 0, true);
  }
});

test('a start at the position is shown as such; a known place there is named', async () => {
  const unnamed = await ask('ru', 'как доехать до Бочиры');
  assert.match(unnamed.answer, /^Ваша позиция → Бозжыра\. /u);
  const named = await ask('en', 'how do I get to Bochira', { node: AKTAU });
  assert.match(named.answer, /^Aktau → Bozzhyra\. /u);
  const here = await ask('kk', 'Осы жерден Бочираға қалай баруға болады');
  assert.match(here.answer, /^Қазіргі орныңыз → Бозжыра\. /u);
});

test('never a route to the current position or back to the named start', async () => {
  await refuses([
    ['ru', 'сколько ехать из Актау'],
    ['ru', 'сколько ехать из Бозжыры'],
    ['ru', 'из Актау в Актау сколько ехать'],
    ['ru', 'как доехать до Актау', { node: AKTAU }],
    ['ru', 'сколько ехать', { node: AKTAU }],
    ['ru', 'успею ли до заката', { node: AKTAU, now: '2026-11-29T08:00:00+05:00' }],
    ['ru', 'как доехать до Алматы', { node: AKTAU }],
    ['ru', 'сколько ехать из Актау', { node: HERE, target: AKTAU }],
    ['kk', 'Ақтаудан қанша уақыт жүреміз'],
    ['kk', 'Ақтауға қалай баруға болады', { node: AKTAU }],
    ['en', 'how long is the drive from Aktau'],
    ['en', 'how do I get to Aktau', { node: AKTAU }],
    ['en', 'how far is it from Bozzhyra'],
  ], noDestination);
});

test('an unknown destination or start, or two readings, is refused', async () => {
  await refuses([
    ['ru', 'из Актау в Алматы сколько ехать'],
    ['ru', 'как доехать из Шетпе до Алматы'],
    ['ru', 'сколько ехать до Алматы', { node: AKTAU, target: BEKET }],
    ['ru', 'из Актау в Мангистау сколько ехать'],
    ['kk', 'Ақтаудан Алматыға қанша шақырым'],
    ['kk', 'Алматыға қашан жетеміз', { node: AKTAU, target: BEKET }],
    ['en', 'how long to drive from Aktau to Almaty'],
    ['en', 'how far is it from Aktau to Mangystau'],
  ], noDestination);
  await refuses([
    ['ru', 'как доехать из Алматы в Бозжыру'],
    ['ru', 'из алматы в бозжыру сколько ехать'],
    ['kk', 'Алматыдан Бозжыраға қанша шақырым'],
    ['en', 'how long to drive from Almaty to Bozzhyra'],
    // Too short to be recognised by ear, so the start is unknown rather than the traveller's position.
    ['ru', 'из Актоу в Бозжыру сколько ехать'],
    ['ru', 'расстояние между Актау и Алматы'],
    ['ru', 'расстояние Актау - Алматы'],
    ['ru', 'сколько ехать до Бозжыры или до Шеркалы'],
    ['ru', 'из Актау в Шетпе и дальше в Бозжыру сколько ехать'],
    ['ru', 'как доехать до Бекет-Ата через Шетпе из Актау'],
  ]);
});

test('a preset target stays unless the question names another destination', async () => {
  const trip = { node: AKTAU, target: BEKET };
  for (const [lang, question] of [
    ['ru', 'сколько еще ехать?'], ['kk', 'Нысанаға дейінгі қашықтық қандай'], ['en', 'how long is the drive'],
    ['ru', 'сколько ехать до Бикет ата'],
  ] as const) {
    assert.equal((await ask(lang, question, trip)).values?.['to'], BEKET, question);
  }
  const other = await ask('ru', 'сколько ехать до Бочиры', trip);
  assert.equal(other.values?.['to'], BOZZHYRA);
  assert.match(other.answer, /^Актау → Бозжыра\. /u);
  // The trip's own point beside the named place is the same destination.
  const beside = await ask('ru', 'сколько ехать до Бекет-Ата', { node: AKTAU, target: BESIDE_BEKET });
  assert.equal(beside.values?.['to'], BESIDE_BEKET);
  assert.match(beside.answer, /^Актау → Бекет-Ата\. /u);
});

test('wording around a name is not a second place, and "we will be in X" is not where we are', async () => {
  for (const [lang, question] of [
    ['en', 'How Far Is Bozzhyra From Here'], ['en', 'how long is the drive, Bozzhyra Tract'],
    ['ru', 'расстояние между мной и Бозжырой'],
  ] as const) {
    assert.equal((await ask(lang, question)).values?.['to'], BOZZHYRA, question);
  }
  const later = await ask('ru', 'будем ли мы в Бозжыре до заката', { node: HERE, now: '2026-11-29T08:00:00+05:00' });
  assert.deepEqual([later.values?.['from'], later.values?.['to']], [HERE, BOZZHYRA], later.answer);
});

test('sunset questions take both ends from the text too', async () => {
  const answer = await ask('ru', 'успею из Актау в Бочиру до заката', { now: '2026-11-29T08:00:00+05:00' });
  assert.deepEqual([answer.values?.['from'], answer.values?.['to']], [AKTAU, BOZZHYRA]);
  assert.match(answer.answer, /^Актау → Бозжыра\. Расчётное прибытие/u);
});

test('the optional online step rebuilds the same route sentence from the record', async () => {
  const question = 'how long is the drive from Aktau to Bochira';
  const { calc, ...rest } = await answerAll({
    questions: [{ ok: true, line: 1, value: { qid: 'q', lang: 'en', question, context: { node: HERE } } }],
    trips: [], graph, places, features: {} as never, competition: {} as never, catalogue: [], root: ROOT,
  });
  const result = await rephraseOnline(
    { question, offline: rest.answers[0]!, places: places as never, calculations: calc as never },
    { enabled: true, online: true, apiKey: 'test', fetch: async () => { throw new Error('offline test'); } });
  assert.equal(result.reason, 'nothing_to_rephrase', String(result.check));
});
