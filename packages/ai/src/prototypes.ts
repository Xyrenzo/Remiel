import type { AiIntent } from '@remiel/contracts/ai-runtime';

/**
 * Extra kNN prototypes, team-written for round 2 (machine-written, not reviewed by a native speaker).
 * They are separate from `research/ai-eval/heldout/*.json`; no validation text was read while writing them.
 */
export const extraPrototypes: readonly (readonly [AiIntent, readonly string[]])[] = [
  ['nearest_fuel', [
    'топливо на нуле, нужна ближайшая колонка', 'где рядом можно залить бак',
    'жанармайым бітіп қалды, жақын жерден қайда құюға болады', 'көлікке отын құятын ең таяу орын',
    'we need gas soon, where is the nearest pump', 'nearest place to put fuel in our car',
  ]],
  ['nearest_medical', [
    'пассажиру нужна медицинская помощь, куда ехать', 'человек травмировался, где ближайшие врачи',
    'жолаушыға медициналық көмек керек, қайда барамыз', 'кісі ауырып қалды, ең жақын дәрігер қайда',
    'we need medical help, where is the nearest doctor', 'where can a sick passenger be treated nearby',
  ]],
  ['nearest_water', [
    'вода закончилась, где ближайшее место набрать', 'су таусылды, ең жақын су алатын жер қайда',
    'we are out of water, where is the nearest refill',
  ]],
  ['route_howto', [
    'проведи нас до цели поездки', 'далеко ли еще до цели', 'межеге дейін қалай жүреміз', 'мақсатқа дейін қашықтық қалай',
    'lead us to our destination', 'is there much driving left',
  ]],
  ['sunset_eta', [
    'мы приедем засветло или уже в темноте', 'жарық кезінде жетіп үлгереміз бе', 'will there still be daylight on arrival',
  ]],
  ['safety', [
    'на что обратить внимание, чтобы не пострадать', 'какие угрозы есть в этой местности',
    'бұл маңда қандай нәрседен абай болу қажет', 'what dangers should visitors be careful about',
  ]],
  ['access', [
    'какое дорожное покрытие ведет к объекту', 'нысанға баратын жолдың төсемі қандай',
    'is the track to the site paved or dirt',
  ]],
  ['description', [
    'что представляет собой этот объект', 'чем интересно это место', 'бұл орын несімен қызықты', 'бұл қандай жер',
    'what kind of place is this', 'why is this place worth knowing',
  ]],
];

/**
 * Off-topic and unanswerable questions. Winning here means "abstain". Topics follow the dev traps and
 * general chat only, so the remaining topics in test.json measure how well rejection generalizes.
 */
export const rejectPrototypes: readonly string[] = [
  'где здесь туалет', 'мұнда әжетхана бар ма', 'дәретхана қай жерде', 'is there a restroom here',
  'где оставить автомобиль на стоянке', 'машина тұрағы қайда', 'where is the parking lot',
  'можно ли здесь плавать', 'мұнда суға түсуге бола ма', 'is swimming possible here',
  'можно ли прийти с домашним животным', 'үй жануарын ертіп келуге бола ма', 'are pets allowed here',
  'какие звери и птицы здесь обитают', 'бұл жерде қандай аң-құс бар', 'what wildlife is found here',
  'можно ли летать на квадрокоптере', 'квадрокоптер ұшыруға бола ма', 'may I fly a quadcopter here',
  'можно ли развести костер', 'от жағуға бола ма', 'is making a fire allowed',
  'сколько метров в глубину', 'неше метр тереңдікте', 'what is the depth in metres',
  'кто архитектор этого сооружения', 'мұны кім тұрғызған', 'who was the architect',
  'какова посещаемость за год', 'жыл сайын қанша келуші болады', 'what is the annual number of visitors',
  'много ли сейчас народу', 'қазір ол жерде адам көп пе', 'is it busy right now',
  'есть ли услуги гида', 'гид жалдауға бола ма', 'are guided tours offered',
  'где продают подарки на память', 'естелік сыйлықтар қайдан алуға болады', 'is there a gift shop',
  'кто руководитель учреждения', 'мекеме басшысы кім', 'who is the head of the institution',
  'какой курс валют', 'валюта бағамы қандай', 'what are the currency rates',
  'пошути', 'бірдеңе айтып күлдірші', 'say something funny',
  'расписание рейсовых автобусов', 'рейстік автобус кестесі', 'public bus timetable',
  'какая обстановка на дорогах с заторами', 'жолда кептеліс бар ма', 'how is the traffic jam situation',
  'какой счет в матче', 'ойын есебі қандай', 'what was the score of the match',
  'реши пример по математике', 'есепті шығарып берші', 'solve this arithmetic problem',
];
