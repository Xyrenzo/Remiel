import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGazetteer } from './gazetteer.ts';
import { answerQuestions } from './index.ts';
import type { AskCalculator, AskKbField, AskKbPlace } from './types.ts';

// A synthetic KB with the shapes that caused trouble: a hotel branded with the word for "sea", a town that
// shares the region's name, a depression below sea level, a cape on a sea and a serial property.
const field = (en: string, ru: string, kk: string): AskKbField => ({
  text: { en, ru, kk },
  i18n: { en: { status: 'needs_review' }, ru: { status: 'needs_review' }, kk: { status: 'needs_review' } },
  basis: 'stated', source_ids: ['s'],
});
const place = (id: string, type: string, names: AskKbPlace['names'], fields: AskKbPlace['fields'] = {}): AskKbPlace => ({
  id, type, names, aliases: [], fields, sources: [{ id: 's', kind: 'test', url: 'https://example.invalid' }],
});
const places = [
  place('hollow', 'natural_landmark', { en: 'Karakum Hollow', ru: 'Впадина Каракум', kk: 'Қарақұм ойпаты' }, {
    description: field('A depression, 90 m below sea level on the map.', 'Впадина, 90 м ниже уровня моря на карте.',
      'Ойпат, картада теңіз деңгейінен 90 м төмен.'),
  }),
  place('point', 'natural_landmark', { en: 'Cape Aksu', ru: 'Мыс Аксу', kk: 'Ақсу мүйісі' }, {
    description: field('A cape on the Caspian Sea.', 'Мыс на Каспийском море.', 'Каспий теңізіндегі мүйіс.'),
  }),
  place('hotel', 'accommodation', { en: 'Hotel "Teniz"', ru: 'Гостиница «Теңіз»', kk: '«Теңіз» қонақ үйі' }, {
    description: field('A hotel.', 'Гостиница.', 'Қонақ үй.'),
  }),
  place('plain-hotel', 'accommodation', { en: 'Hotel "Hotel" (near Aksu)', ru: 'Гостиница «Отель» (около Аксу)' }, {
    description: field('Another hotel.', 'Другая гостиница.', 'Басқа қонақ үй.'),
  }),
  place('town', 'settlement', { en: 'Mangystau', ru: 'Мангистау', kk: 'Маңғыстау' }, {
    description: field('A settlement, population 100.', 'Посёлок, население 100.', 'Кент, халқы 100.'),
  }),
  place('series', 'heritage_site', {
    en: 'Rock mosques of Mangystau', ru: 'Скальные мечети Мангистау', kk: 'Маңғыстаудың жартас мешіттері',
  }, {
    description: field('A serial property that consists of three rock-cut mosques.',
      'Серийный объект из трёх скальных мечетей.', 'Үш жартас мешітінен тұратын сериялық нысан.'),
    heritage: field('On a national list.', 'В национальном списке.', 'Ұлттық тізімде.'),
  }),
];
const calculate: AskCalculator = ({ intent }) => intent === 'route_howto' ?
  { citation: 'calc:t#route', record: { ref: 'calc:t#route', values: {} }, facts: { intent, distance_km: 1, drive_min: 2 } } : null;

async function cited(questions: readonly string[]): Promise<string[][]> {
  const answers = await answerQuestions(questions.map((question, i) => ({ qid: `q${i}`, question })), { places, calculate });
  return answers.map(answer => answer.citations);
}
async function expectAll(citation: string | null, questions: readonly string[]) {
  const results = await cited(questions);
  for (const [i, citations] of results.entries()) {
    assert.deepEqual(citations, citation === null ? [] : [citation], questions[i]);
  }
}

test('height relative to sea level is read from the description, not turned into a route', async () => {
  await expectAll('kb:place:hollow#description', [
    'How far below sea level is Karakum Hollow?',
    'На сколько метров ниже уровня моря Впадина Каракум?',
    'Қарақұм ойпаты теңіз деңгейінен қанша метр төмен?',
  ]);
});

test('a coast question is answered from a description that names the sea', async () => {
  await expectAll('kb:place:point#description', [
    'On which sea is Cape Aksu?',
    'На берегу какого моря Мыс Аксу?',
    'Ақсу мүйісі қай теңіздің жағасында?',
  ]);
});

test('an attribute the description does not state stays unanswered', async () => {
  await expectAll(null, [
    'On which sea is Karakum Hollow?',
    'How far below sea level is Cape Aksu?',
    'How deep is the water at Cape Aksu?',
    'Can I swim in the sea at Cape Aksu?',
    'What shape are the rocks at Cape Aksu?',
    'Which sites are in the Karakum Hollow series?',
    'Можно ли купаться в море у мыса Аксу?',
    'Ақсу мүйісінде теңізде шомылуға бола ма?',
  ]);
});

test('a brand that is an ordinary word needs a word for its kind of business', async () => {
  await expectAll(null, ['Teniz', 'Расскажи про теңіз', 'What is a hotel?', 'Tell me about the hotel']);
  const link = buildGazetteer(places);
  const linked = (text: string) => link(text).matches.map(match => match.placeId);
  assert.deepEqual(linked('Where is the Teniz hotel?'), ['hotel']);
  assert.deepEqual(linked('Расскажи про теңіз'), []);
  assert.deepEqual(linked('What is a hotel?'), []);
});

test('the members of a serial property come from its description, not from its heritage status', async () => {
  await expectAll('kb:place:series#description', [
    'Which sites are in the Mangystau rock mosques series?',
    'Какие места входят в серию скальных мечетей Мангистау?',
  ]);
  await expectAll(null, [
    'Which sites in the Mangystau rock mosques series are open today?',
    'Which mosques in the Mangystau rock mosques series have toilets?',
  ]);
});

test('the bare region name is not a question about the town that shares it', async () => {
  await expectAll(null, ['What is the population of Mangystau region?', 'Tell me about Mangystau']);
  await expectAll('kb:place:town#description', ['How many people live in the town of Mangystau?']);
});
