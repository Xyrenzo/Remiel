import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { allowedEdits, createNameIndex, editDistance, foldName, isLiteralMatch, soundKey } from './fuzzy.ts';
import { buildGazetteer } from './gazetteer.ts';
import { answerQuestions } from './index.ts';
import { oneEditApart } from './sound-link.ts';
import type { AskKbPlace } from './types.ts';

const places = readFileSync(new URL('../../../data/kb/places.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line) as AskKbPlace);
const search = createNameIndex(places.map(place => ({
  id: place.id, names: [...Object.values(place.names).filter(name => name !== undefined), ...place.aliases],
})));
const link = buildGazetteer(places);
const linked = (text: string) => link(text).matches.map(match => match.placeId);

const spellings: Record<string, readonly string[]> = {
  bozzhyra: ['Бозжыра', 'Bozzhyra', 'Бочира', 'Божзира', 'Бозжира', 'Bozjyra', 'Bozhira', 'bochira', 'БОЗЖЫРА', 'Boz-zhyra'],
  'beket-ata': ['Бекет-Ата', 'Бикет ата', 'Beket ata', 'Бекетата', 'бекит ата', 'Beket Ata', 'beketata'],
  tuzbair: ['Тұзбайыр', 'Тузбаир', 'Тузбайр', 'Tuzbair', 'тузбаер', 'Tuz-bair', 'Тузбайыр'],
  sherkala: ['Шерқала', 'Шеркала', 'Sherqala', 'Sherkala', 'Шер кала', 'шеркола', 'cherkala', 'гора Шеркола'],
  karagiye: ['Қарақия', 'Карагие', 'каракия', 'Karagiye', 'Karagie', 'Qaraqiya'],
  torysh: ['Торыш', 'Torysh', 'torish', 'торыщ'],
  'shopan-ata': ['Шопан-Ата', 'Шопан ата', 'Shopan Ata', 'Chopan-Ata', 'шопанота', 'Шопаната'],
  'np-aktau': ['Ақтау', 'Актау', 'Aktau', 'Aqtau', 'aktaw', 'Актао'],
  'np-zhanaozen': ['Жаңаөзен', 'Жанаозен', 'Zhanaozen', 'Jañaözen', 'Джанаозен', 'Janaozen', 'жанозен'],
  'shakpak-ata': ['Шақпақ-Ата', 'Шакпак ата', 'шахпак ата', 'shakpakata'],
  'np-beyneu': ['Бейнеу', 'Beyneu', 'Beineu', 'бейну'],
};

test('the picker puts the intended place first for tourists\' spellings', () => {
  for (const [id, typed] of Object.entries(spellings)) {
    for (const query of typed) assert.equal(search(query)[0]?.id, id, query);
  }
});

test('a match reports how it was found and which name matched', () => {
  const [exact] = search('Bozjyra');
  assert.deepEqual([exact?.kind, foldName(exact!.alias)], ['exact', foldName('Bozjyra')]);
  const [heard] = search('Бочира');
  assert.equal(heard?.kind, 'sound');
  assert.equal(isLiteralMatch(heard!.kind), false);
  assert.ok(heard!.score < exact!.score);
  assert.equal(search('Бозж')[0]?.kind, 'prefix');
  assert.equal(search('смотровая Бозжира')[0]?.id, 'bozzhyra-viewpoint');
  assert.equal(search('Бозжира смотровая')[0]?.id, 'bozzhyra-viewpoint', 'word order is free');
});

test('unrelated text matches no place', () => {
  for (const query of ['xyzzy', 'Алматы', 'Астана', 'Атырау', 'Шымкент', 'Москва', 'Paris', 'пицца', '!!!', '']) {
    assert.deepEqual(search(query), [], query);
  }
});

test('a misspelling never ranks an unrelated place', () => {
  const ids = (query: string) => search(query).map(match => match.id);
  assert.ok(ids('Бочира').every(id => id.startsWith('bozzhyra')), ids('Бочира').join());
  assert.ok(!ids('Шопан-Ата').includes('shakpak-ata'));
  assert.ok(!ids('Шакпак ата').includes('shopan-ata'));
  assert.ok(!ids('Бикет ата').includes('masat-ata'));
});

test('folding merges Kazakh, Russian and Latin spellings of one sound', () => {
  for (const group of [
    ['Шерқала', 'Шеркала', 'Sherqala'], ['Жаңаөзен', 'Жанаозен', 'Zhanaozen', 'Jañaözen', 'Джанаозен'],
    ['Бекет-Ата', 'бекет ата', 'BEKET  ATA'], ['Ұлы Үстірт', 'Улы Устирт'], ['Һ х', 'x x'],
  ]) assert.equal(new Set(group.map(foldName)).size, 1, group.join(' / '));
  assert.equal(new Set(['Бочира', 'Божзира', 'Bozhira', 'Бозжыра', 'Bozjyra'].map(text => soundKey(foldName(text)))).size, 1);
});

const anyName = fc.oneof(
  fc.string({ unit: 'binary' }),
  fc.string({ unit: fc.constantFrom(...'абгғджзийклқмнңоөпрстуұүфхһцчшщыіьэюяәё bcdghjkpqsvwxyz-’\'()İß№ЙЁ') }),
);

test('property: folding and the sound key are idempotent', () => {
  fc.assert(fc.property(anyName, text => {
    const folded = foldName(text);
    assert.equal(foldName(folded), folded);
    assert.equal(soundKey(soundKey(folded)), soundKey(folded));
  }), { numRuns: 2000 });
});

test('property: folded text ignores case, hyphens and repeated spaces', () => {
  fc.assert(fc.property(fc.constantFrom(...places.map(place => place.names.kk!)), name => {
    assert.equal(foldName(name.toUpperCase()), foldName(name));
    assert.equal(foldName(`  ${name.replaceAll(' ', ' - ')}  `), foldName(name));
  }));
});

test('property: edit distance is symmetric, and the cap only truncates it', () => {
  const word = fc.string({ unit: fc.constantFrom(...'abcdz'), maxLength: 8 });
  fc.assert(fc.property(word, word, fc.integer({ min: 0, max: 4 }), (a, b, max) => {
    const full = editDistance(a, b);
    assert.equal(full, editDistance(b, a));
    assert.equal(editDistance(a, b, max), Math.min(full, max + 1));
    assert.equal(full === 0, a === b);
  }), { numRuns: 1000 });
});

test('property: search never fails and scores stay in range', () => {
  fc.assert(fc.property(anyName, text => {
    for (const match of search(text).slice(0, 5)) assert.ok(match.score > 0 && match.score <= 1);
  }), { numRuns: 200 });
});

test('property: the quick one-edit check agrees with the edit distance', () => {
  const word = fc.string({ unit: fc.constantFrom(...'abz'), maxLength: 7 });
  fc.assert(fc.property(word, word, (a, b) => {
    assert.equal(oneEditApart(a, b), editDistance(a, b) === 1);
  }), { numRuns: 3000 });
});

test('short words allow no or one edit', () => {
  assert.deepEqual([3, 4, 7, 8].map(allowedEdits), [0, 1, 1, 2]);
});

test('the assistant links a place spelled by ear', () => {
  const cases: [string, string][] = [
    ['Бочира қалай баруға болады', 'bozzhyra'], ['как доехать до Божзиры', 'bozzhyra'],
    ['how do I get to Bozhyra', 'bozzhyra'], ['дождь в боджире', 'bozzhyra'],
    ['как добраться до Бикет Аты', 'beket-ata'], ['Бикет атаға қалай барамыз', 'beket-ata'],
    ['Расскажи про Бекит ата', 'beket-ata'], ['шахпак ата правила посещения', 'shakpak-ata'],
    ['султан епи правила', 'sultan-epe'], ['Жанозен', 'np-zhanaozen'],
  ];
  for (const [text, id] of cases) assert.deepEqual(linked(text), [id], text);
  const [match] = link('как доехать до Божзиры').matches;
  assert.deepEqual([match?.method, match?.sound, 'как доехать до Божзиры'.slice(...match!.span!)], ['fuzzy', true, 'Божзиры']);
});

test('the by-ear rules stay silent on other places and ordinary words', () => {
  for (const text of [
    'где ближайшая заправка', 'как доехать до Алматы', 'расскажи про Астану', 'как доехать до Атырау',
    'расскажи про Бурабай', 'расскажи про Чарынский каньон', 'расскажи про Шымбулак', 'озеро Балхаш', 'пирамиды Гизы',
    'мечеть Бейбарса', 'бочка бензина', 'это шикарное место', 'можно ли купаться в море', 'what is the weather tomorrow',
    'бозторғай туралы айт', 'сколько стоит бозе', 'Mangystau region rules', 'Қожа Ахмет Яссауи кесенесі', 'бекет атау',
  ]) assert.deepEqual(link(text).matches.filter(match => match.sound), [], text);
});

test('two places heard in one question are not guessed', () => {
  assert.deepEqual(link('Бочира или Бикет ата').matches.filter(match => match.sound), []);
});

test('a name found as written silences the guess', () => {
  const matches = link('из Актау в Бочиру').matches;
  assert.deepEqual(matches.filter(match => match.sound), []);
  assert.ok(matches.some(match => match.placeId === 'np-aktau'));
});

test('the guess can be switched off', () => {
  assert.deepEqual(link('Бочира', undefined, false).matches, []);
});

test('a misspelled place in the text wins over the position in the context', () => {
  const context = { node: places.find(place => place.id === 'np-aktau')!.graph!.node_id! };
  assert.deepEqual(link('как доехать до Божзиры', context).matches.map(match => match.placeId), ['bozzhyra']);
});

test('ask answers a misspelled question from the intended record', async () => {
  const answers = await answerQuestions([
    { qid: 'a', question: 'Что такое Бочира?' }, { qid: 'b', question: 'tell me about Bozhira' },
    { qid: 'c', question: 'Расскажи про Бекит ата' },
  ], { places });
  assert.deepEqual(answers.map(answer => answer.citations), [
    ['kb:place:bozzhyra#description'], ['kb:place:bozzhyra#description'], ['kb:place:beket-ata#description'],
  ]);
});

test('ask passes a misspelled destination to the route calculator', async () => {
  const targets: (string | undefined)[] = [];
  await answerQuestions([{ qid: 'r', question: 'как доехать до Божзиры' }], {
    places, calculate: ({ targetPlace }) => { targets.push(targetPlace?.id); return null; },
  });
  assert.deepEqual(targets, ['bozzhyra']);
});
