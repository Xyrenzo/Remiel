// Fixes from the 2026-12-01 review, through `ask` and `assess` themselves: the real KB on small synthetic graphs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '@remiel/core';
import * as config from '@remiel/core/config';
import * as mitigations from '@remiel/core/mitigations';
import * as risk from '@remiel/core/risk';
import { answerAll } from '../src/ask.ts';
import { assessTrips } from '../src/assess.ts';
import { sacredRulesFrom } from '../src/kbrules.ts';
import type { InputLine } from '../src/jsonl.ts';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const places = readFileSync(join(ROOT, 'data', 'kb', 'places.jsonl'), 'utf8')
  .split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as { id: string });

type Edge = { id: string; from: string; to: string; km: number; surface?: string; coords?: [number, number][] | null };
function graphOf(edges: readonly Edge[]) {
  return parse.parseGraph({
    type: 'FeatureCollection',
    features: edges.map(({ id, from, to, km, surface, coords }) => ({
      type: 'Feature',
      properties: {
        id, from, to, length_km: km, surface: surface ?? 'asphalt', offroad: false, requires_4wd: false,
        no_coverage: false, sor: false, open_terrain: false, restricted: false,
      },
      geometry: coords === null ? null : { type: 'LineString', coordinates: coords ?? [[51, 43.6], [51.1, 43.6]] },
    })),
  });
}
// The CLI's own settings (commands.ts loadSettings).
const compJson = JSON.parse(readFileSync(join(ROOT, 'config', 'competition.json'), 'utf8')) as unknown;
const competition = config.resolveCompetition(compJson).value;
competition.missingPolicy = risk.missingPolicyFromConfig(compJson);
const catalogue = mitigations.parseMitigationsCsv(readFileSync(join(ROOT, 'data', 'mitigations.csv'), 'utf8'));
const settings = { competition, catalogue, hasSacredRules: sacredRulesFrom(places) };
const lines = (values: readonly unknown[]): InputLine[] => values.map((value, i) => ({ ok: true, line: i + 1, value }) as InputLine);

/** The ТЗ §5.1 training graph: A–B 60 km asphalt, B–C 30 km dirt, no coordinates. */
const T001_GRAPH = graphOf([
  { id: 'AB', from: 'A', to: 'B', km: 60, coords: null },
  { id: 'BC', from: 'B', to: 'C', km: 30, surface: 'dirt', coords: null },
]);
const WINDOW_C = [{ node: 'C', sunset_at: '2026-11-28T17:00:00+05:00', next_sunrise_at: '2026-11-29T08:00:00+05:00' }];
const baseTrip = {
  vehicle: { drive: '4WD', full_range_km: 1000, fuel_fraction: 1 }, vehicles: 2, people: 2, water_l: 30,
  weather: { temp_c: 18, gust_m_s: 3, rain_72h_mm: 0 },
};

type Lang = 'kk' | 'ru' | 'en';
async function ask(
  lang: Lang, question: string, context: Record<string, string> | null = null,
  { graph = T001_GRAPH, trips = [] as unknown[] } = {},
) {
  const { answers, calc } = await answerAll({
    questions: lines([{ qid: 'q', lang, question, ...(context ? { context } : {}) }]),
    trips: lines(trips), graph, places, features: {} as never, competition, catalogue, root: ROOT,
  });
  return { ...answers[0]!, calc: calc as { ref: string; values: Record<string, unknown> }[] };
}

test('"жанармай (құю) бекеті" is a fuel station, not Beket-Ata; the name itself still links', async () => {
  const graph = graphOf([{ id: 'XF', from: 'X', to: 'F', km: 12 }]);
  const trips = [{ trip_id: 'T-F', days: [{ day: 1, nodes: ['X', 'F'], stops: [], start_at: '2026-11-28T09:00:00+05:00' }], ...baseTrip,
    fuel_stations: [{ node: 'F', name: 'АЗС у развилки', available: true }] }];
  for (const question of ['Ең жақын жанармай құю бекеті қайда?', 'Ең жақын жанармай бекеті қайда?']) {
    const answer = await ask('kk', question, { trip_id: 'T-F', node: 'X' }, { graph, trips });
    assert.equal(answer.abstained, false, answer.answer);
    assert.ok(!answer.citations.some(c => c.includes('beket-ata')), `${question}: ${answer.citations}`);
    assert.deepEqual(answer.citations, ['calc:T-F#nearest_fuel'], answer.answer);
    assert.match(answer.answer, /АЗС у развилки.*12 км/u);
  }
  const rules = await ask('kk', 'Бекет-Атаға барудың ережелері қандай?');
  assert.ok(rules.citations.includes('kb:place:beket-ata#rules'), rules.answer);
});

test('a station the trip lists by node only is still the nearest available one (ТЗ §4.3, §4.8)', async () => {
  const graph = graphOf([{ id: 'XQ1', from: 'X', to: 'Q1', km: 10 }, { id: 'XQ2', from: 'X', to: 'Q2', km: 10 },
    { id: 'XQ3', from: 'X', to: 'Q3', km: 5 }]);
  const trips = [{ trip_id: 'T-Q', days: [{ day: 1, nodes: ['X', 'Q1'], stops: [], start_at: '2026-11-28T09:00:00+05:00' }], ...baseTrip,
    fuel_stations: ['Q2', 'Q1', { node: 'Q3', available: false }] }];
  const answer = await ask('en', 'Where is the nearest fuel station?', { trip_id: 'T-Q', node: 'X' }, { graph, trips });
  assert.equal(answer.abstained, false, answer.answer);
  // Equal length: the smaller ID wins; the unavailable station is skipped.
  assert.match(answer.answer, /node Q1, 10 km/u);
  assert.equal(answer.calc[0]?.values['station_node'], 'Q1');
});

test('official contacts in the KB are answered (112, ДЧС), in all three languages', async () => {
  for (const [lang, question] of [
    ['ru', 'Какой номер экстренной службы в Казахстане?'], ['en', 'What is the phone number of DChS Mangystau?'],
    ['kk', 'Маңғыстау ТЖД телефон нөмірі қандай?'], ['en', 'Who should I call in an emergency?'],
  ] as const) {
    const answer = await ask(lang, question);
    assert.equal(answer.abstained, false, `${question}: ${answer.answer}`);
    assert.ok(answer.citations.some(c => /#contacts$/u.test(c)), `${question}: ${answer.citations}`);
    assert.match(answer.answer, /112/u, question);
  }
});

test('trip safety without site safety notes: the way there, its signal and steppe advice, and the gap is said', async () => {
  for (const [lang, question] of [['en', 'is it safe to drive to bozjyra alone'], ['ru', 'Безопасно ли ехать в Бозжыру на одной машине?'],
    ['kk', 'Бозжыраға бір көлікпен бару қауіпсіз бе?']] as const) {
    const answer = await ask(lang, question);
    assert.equal(answer.abstained, false, answer.answer);
    assert.ok(answer.citations.includes('kb:place:mangystau-steppe-safety#safety'), String(answer.citations));
    assert.ok(answer.citations.includes('kb:place:bozzhyra#coverage'), String(answer.citations));
    assert.deepEqual(answer.missing, ['bozzhyra#safety']);
  }
});

test('the trip risk level is answered in Kazakh too', async () => {
  const trips = [{ trip_id: 'T-R', days: [{ day: 1, nodes: ['A', 'C'], stops: [], start_at: '2026-11-28T14:00:00+05:00', night_windows: WINDOW_C }],
    ...baseTrip, vehicle: { drive: '4WD', full_range_km: 200, fuel_fraction: 0.5 }, vehicles: 1 }];
  const answer = await ask('kk', 'Сапарымның қауіп деңгейі қандай?', { trip_id: 'T-R', node: 'A' }, { trips });
  assert.equal(answer.abstained, false, answer.answer);
  assert.deepEqual(answer.citations, ['calc:T-R#risk']);
  assert.match(answer.answer, /қызыл/u);
});

test('visiting rules cite #rules; official-rules questions still refuse; a mosque in general gets the general rules', async () => {
  const shakpak = await ask('en', 'What are the visiting rules at Shakpak-Ata?');
  assert.deepEqual(shakpak.citations, ['kb:place:shakpak-ata#rules']);
  assert.match(shakpak.answer, /apply to every mosque/u);
  const beket = await ask('ru', 'Какие правила посещения Бекет-Ата?');
  assert.deepEqual(beket.citations, ['kb:place:beket-ata#rules', 'kb:place:beket-ata#etiquette']);
  const official = await ask('ru', 'Какие официальные правила посещения Шакпак-Ата?');
  assert.equal(official.abstained, true, official.answer);
  assert.match(official.answer, /правила посещения/u);
  const general = await ask('ru', 'Как вести себя в подземной мечети?');
  assert.deepEqual(general.citations, ['kb:place:rock-mosques-unesco-series#rules']);
});

test('a refusal names what was asked in the user\'s words', async () => {
  for (const [lang, question, word] of [['ru', 'Есть ли банкомат в Бекет-Ата?', '«банкомат»'], ['en', 'Is there an ATM at Beket-Ata?', '“ATM”'],
    ['kk', 'Бекет-Атада банкомат бар ма?', '«банкомат»']] as const) {
    const answer = await ask(lang, question);
    assert.equal(answer.abstained, true, answer.answer);
    assert.ok(answer.answer.includes(word), answer.answer);
  }
});

test('the sunset answer counts the planned stops, as assess does (ТЗ §4.2)', async () => {
  const trips = [{ trip_id: 'T-STOP', days: [{ day: 1, nodes: ['A', 'B', 'C'], start_at: '2026-11-28T14:00:00+05:00',
    stops: [{ node: 'B', duration_min: 70 }], night_windows: WINDOW_C }], ...baseTrip }];
  const assessed = assessTrips(lines(trips), T001_GRAPH, settings);
  assert.equal(assessed.records[0]!['risk'], 'yellow');
  const stop = await ask('ru', 'Успею ли до заката?', { trip_id: 'T-STOP', node: 'A', target: 'C', now: '2026-11-28T14:00:00+05:00' }, { trips });
  assert.match(stop.answer, /прибытие в 17:10, закат в 17:00\. Прибытие после заката на 10 мин/u);
  assert.equal(stop.calc[0]?.values['stops_min'], 70);
  // Without stops nothing changes: T-001's Q-001.
  const plain = [{ trip_id: 'T-001', days: [{ day: 1, nodes: ['A', 'C'], start_at: '2026-11-28T14:00:00+05:00', stops: [], night_windows: WINDOW_C }],
    ...baseTrip, vehicle: { drive: '4WD', full_range_km: 200, fuel_fraction: 0.5 }, vehicles: 1 }];
  const q001 = await ask('ru', 'Успею ли до заката?', { trip_id: 'T-001', node: 'A', target: 'C', now: '2026-11-28T14:00:00+05:00' }, { trips: plain });
  assert.equal(q001.answer, 'Расчётное прибытие в 16:00, закат в 17:00. Прибытие до заката. Запас времени — 60 мин.');
  assert.deepEqual(q001.citations, ['calc:T-001#route']);
});

test('the sunset answer follows mandatory waypoints without a scheduled stop', async () => {
  const graph = graphOf([
    { id: 'AB', from: 'A', to: 'B', km: 60 },
    { id: 'BC', from: 'B', to: 'C', km: 30, surface: 'dirt' },
    { id: 'AC', from: 'A', to: 'C', km: 10 },
  ]);
  const now = '2026-11-28T16:00:00+05:00';
  const trips = [{ trip_id: 'T-VIA', days: [{ day: 1, nodes: ['A', 'B', 'C'], start_at: now,
    stops: [], night_windows: WINDOW_C }], ...baseTrip }];
  assert.equal(assessTrips(lines(trips), graph, settings).records[0]!['risk'], 'yellow');
  const answer = await ask('en', 'Will I arrive before sunset?', { trip_id: 'T-VIA', node: 'A', target: 'C', now }, { graph, trips });
  assert.equal(answer.calc[0]?.values['arrival_at'], '2026-11-28T18:00:00+05:00');
  assert.deepEqual(answer.calc[0]?.values['edges'], ['AB', 'BC']);
});

test('no coordinates and no night windows: a complete trip gets a level, not insufficient_data (ТЗ §4.4)', () => {
  const trips = [
    { trip_id: 'DAY', days: [{ day: 1, nodes: ['A', 'C'], stops: [], start_at: '2026-11-28T09:00:00+05:00' }], ...baseTrip },
    { trip_id: 'NIGHT', days: [{ day: 1, nodes: ['A', 'C'], stops: [], start_at: '2026-11-28T22:30:00+05:00' }], ...baseTrip },
    { trip_id: 'SIGHT', days: [{ day: 1, nodes: ['A', 'C'], stops: [], start_at: '2026-11-28T22:30:00+05:00', points: [{ node: 'C', type: 'sight' }] }], ...baseTrip },
  ];
  const res = assessTrips(lines(trips), T001_GRAPH, settings);
  const levels = Object.fromEntries(res.records.map(r => [r['trip_id'], r['risk']]));
  assert.deepEqual(levels, { DAY: 'green', NIGHT: 'yellow', SIGHT: 'green' });
  const warnings = res.records[0]!['warnings'] as { code: string }[];
  assert.ok(warnings.some(w => w.code === 'night_window_regional'), JSON.stringify(warnings));
});
