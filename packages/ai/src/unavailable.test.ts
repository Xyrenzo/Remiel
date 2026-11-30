import assert from 'node:assert/strict';
import test from 'node:test';
import { UNAVAILABLE_INTENTS, lexiconIntents } from './intent.ts';

const never = (question: string) => lexiconIntents(question).map(({ intent }) => intent).filter(intent => UNAVAILABLE_INTENTS.has(intent));

test('credentials, facts about people and live road conditions are named as unavailable', () => {
  for (const [intent, question] of [
    ['credentials', 'Is the camp Wi-Fi password known?'],
    ['credentials', 'Какой код доступа от ворот?'],
    ['credentials', 'Wi-Fi құпиясөзі қандай?'],
    ['personal_data', 'What is the name of the custodian of the mosque?'],
    ['personal_data', 'and where does he live?'],
    ['personal_data', 'Как зовут смотрителя мечети?'],
    ['personal_data', 'Дайте номер гида'],
    ['personal_data', 'Мешіт шырақшысының аты кім?'],
    ['personal_data', 'ол қайда тұрады'],
    ['road_conditions', 'Will the track be muddy this afternoon?'],
    ['road_conditions', 'What are the road conditions today?'],
    ['road_conditions', 'Дорогу сегодня не размыло?'],
    ['road_conditions', 'Каково состояние трассы сейчас?'],
    ['road_conditions', 'Жол қазір балшық па?'],
  ] as const) assert.deepEqual(never(question), [intent], question);
});

test('ordinary questions are not mistaken for unavailable ones', () => {
  for (const question of [
    'Guide me to the nearest fuel station',
    'Can you guide me: what is the address of the tourism department?',
    'How many people live in Senek?',
    'What animals live there?',
    'What is Sherkala known for?',
    'What is the rescue service phone number?',
    'Сколько жителей живет в Сенеке?',
    'Где находится гора Шеркала?',
    'Телефон департамента туризма',
    'Қараман Ата кешені неден тұрады?',
    'Бейнеуде қанша адам тұрады?',
    'Что входит в комплекс Караман-Ата?',
    'Можно ли проехать после дождя?',
    'What is the road surface to the site?',
    'Как доехать сегодня до Шеркалы?',
  ]) assert.deepEqual(never(question), [], question);
});

test('a password question is not relabelled as contacts, coverage or lodging', () => {
  const intents = lexiconIntents('What is the Wi-Fi password at the guest house?').map(({ intent }) => intent);
  assert.deepEqual(intents, ['credentials']);
});
