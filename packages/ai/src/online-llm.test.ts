import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readField } from './evidence.ts';
import { answerQuestions } from './index.ts';
import { groundingProblem, numbers, sameForm } from './online-grounding.ts';
import type { Unit } from './online-grounding.ts';
import { ONLINE_DEFAULT_MODEL, ONLINE_ENDPOINT, rephraseOnline } from './online-llm.ts';
import type { OnlineFetch, OnlineOptions } from './online-llm.ts';
import type { AskAnswer, AskCalculationResult, AskCalculator, AskKbField, AskKbPlace } from './types.ts';

// Not a real key: no test talks to the network.
const KEY = 'test-key-not-real';

const field = (en: string, ru: string, kk: string): AskKbField => ({
  text: { en, ru, kk },
  i18n: { en: { status: 'needs_review' }, ru: { status: 'needs_review' }, kk: { status: 'needs_review' } },
  basis: 'stated', source_ids: ['s'],
});
const sources = [{ id: 's', kind: 'official', url: 'https://example.invalid' }];
const places: AskKbPlace[] = [
  {
    id: 'cape', type: 'natural_landmark', names: { en: 'Cape Aksu', ru: 'Мыс Аксу', kk: 'Ақсу мүйісі' }, aliases: [], sources,
    fields: {
      description: field('A rocky cape on the Caspian Sea. Whether the road is open is not verified.',
        'Скалистый мыс на Каспийском море. Открыта ли дорога, не подтверждено.',
        'Каспий теңізіндегі жартасты мүйіс. Жолдың ашықтығы расталмаған.'),
      rules: field('Open fires are forbidden.', 'Открытый огонь запрещён.', 'Ашық от жағуға тыйым салынған.'),
    },
  },
  {
    id: 'hill', type: 'natural_landmark', names: { en: 'Mount Bokty', ru: 'Гора Бокты', kk: 'Боқты тауы' }, aliases: [], sources,
    fields: { description: field('A striped mountain.', 'Полосатая гора.', 'Жолақты тау.') },
  },
];

const routeRecord = {
  ref: 'calc:T1#route' as const,
  values: { from: 'node-secret-1', to: 'node-secret-2', edges: ['edge-secret'], distance_km: 42.5, drive_min: 61 },
};
const calculate: AskCalculator = ({ intent }): AskCalculationResult | null => intent !== 'route_howto' ? null :
  { citation: routeRecord.ref, record: routeRecord, facts: { intent, distance_km: 42.5, drive_min: 61 } };

async function offlineAnswer(question: string, lang: 'en' | 'ru' | 'kk' = 'en'): Promise<AskAnswer> {
  const [answer] = await answerQuestions(
    [{ qid: 'Q1', lang, question, context: { trip_id: 'T1', node: 'node-secret-1', target: 'node-secret-2' } }],
    { places, calculate });
  return answer!;
}

type Call = { url: string; headers: Record<string, string>; body: any };
const reply = (sentences: unknown, stop = 'end_turn') => ({
  stop_reason: stop,
  // Claude 5 models may think first; the text block is found by type.
  content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: JSON.stringify({ sentences }) }],
});
function fakeFetch(body: unknown, status = 200): { calls: Call[]; fetch: OnlineFetch } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return { ok: status < 300, status, json: async () => body };
    },
  };
}
const options = (fetch: OnlineFetch, extra: Partial<OnlineOptions> = {}): OnlineOptions =>
  ({ enabled: true, online: true, apiKey: KEY, fetch, ...extra });

const QUESTION = 'Tell me about Cape Aksu';
const GOOD = [
  { text: 'On the Caspian Sea, Cape Aksu is a rocky cape.', citations: ['E1'] },
  { text: 'Whether the road is open is not verified.', citations: ['E1'] },
];
const run = async (offline: AskAnswer, fetch: OnlineFetch, extra: Partial<OnlineOptions> = {}, question = QUESTION) =>
  rephraseOnline({ question, offline, places, calculations: [routeRecord] }, options(fetch, extra));

test('a grounded reply replaces the text and keeps the offline citations', async () => {
  const offline = await offlineAnswer(QUESTION);
  assert.deepEqual(offline.citations, ['kb:place:cape#description']);
  const { calls, fetch } = fakeFetch(reply(GOOD));
  const result = await run(offline, fetch);
  assert.equal(result.source, 'online', `${result.reason} ${result.check}`);
  assert.equal(result.answer.answer, `${GOOD[0]!.text} ${GOOD[1]!.text}`);
  assert.deepEqual(result.answer.citations, offline.citations);
  assert.deepEqual(result.sentences!.map(sentence => sentence.citations), [offline.citations, offline.citations]);
  assert.equal(calls.length, 1);
});

test('the transport is called without a receiver, as a web view fetch requires', async () => {
  const offline = await offlineAnswer(QUESTION);
  const { fetch } = fakeFetch(reply(GOOD));
  const strict: OnlineFetch = function (this: unknown, url, init) {
    if (this !== undefined) throw new TypeError('Illegal invocation');
    return fetch(url, init);
  };
  assert.equal((await run(offline, strict)).source, 'online');
});

test('the request has the documented shape and carries only the question and the evidence', async () => {
  const offline = await offlineAnswer(QUESTION);
  const { calls, fetch } = fakeFetch(reply(GOOD));
  await run(offline, fetch);
  const { url, headers, body } = calls[0]!;
  assert.equal(url, ONLINE_ENDPOINT);
  assert.equal(headers['x-api-key'], KEY);
  assert.equal(headers['anthropic-version'], '2026-10-21');
  assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(body.model, ONLINE_DEFAULT_MODEL);
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'system']);
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.output_config.format.schema.additionalProperties, false);
  assert.deepEqual(JSON.parse(body.messages[0].content), {
    question: QUESTION, answer_language: 'English',
    evidence: [{ id: 'E1', copy_exactly: false, text: offline.answer }],
  });
  assert.ok(!JSON.stringify(body).includes(KEY));
});

test('the model is configurable and effort is only sent where it exists', async () => {
  const offline = await offlineAnswer(QUESTION);
  for (const [model, effort] of [['claude-sonnet-5-5', 'low'], ['claude-haiku-4-5', undefined]] as const) {
    const { calls, fetch } = fakeFetch(reply(GOOD));
    const result = await run(offline, fetch, { model });
    assert.equal(result.model, model);
    assert.equal(calls[0]!.body.model, model);
    assert.equal(calls[0]!.body.output_config.effort, effort);
  }
});

test('no request is made when disabled, offline, without a key or without evidence', async () => {
  const offline = await offlineAnswer(QUESTION);
  const abstained = await offlineAnswer('Is there a toilet at Cape Aksu?');
  assert.equal(abstained.abstained, true);
  const rulesOnly = await offlineAnswer('What are the visiting rules at Cape Aksu?');
  const calculationOnly = await offlineAnswer('How do I get to Mount Bokty?');
  assert.deepEqual(calculationOnly.citations, ['calc:T1#route']);
  let calls = 0;
  const fetch: OnlineFetch = async () => {
    calls++;
    throw new Error('must not be called');
  };
  for (const [reason, answer, extra] of [
    ['disabled', offline, { enabled: false }],
    ['offline', offline, { online: false }],
    ['no_key', offline, { apiKey: '' }],
    ['no_key', offline, { apiKey: null }],
    ['no_key', offline, { apiKey: 'broken\nkey' }],
    ['abstained', abstained, {}],
    ['nothing_to_rephrase', rulesOnly, {}],
    ['nothing_to_rephrase', calculationOnly, {}],
    ['evidence_mismatch', { ...offline, answer: 'Something else.' }, {}],
    ['evidence_mismatch', { ...offline, citations: [...offline.citations, 'kb:place:cape#rules'] as AskAnswer['citations'] }, {}],
    ['cancelled', offline, { signal: AbortSignal.abort() }],
  ] as const) {
    const result = await run(answer, fetch, extra);
    assert.equal(result.reason, reason);
    assert.equal(result.source, 'offline');
    assert.equal(result.answer, answer);
  }
  assert.equal(calls, 0);
});

test('every transport and API failure returns the offline answer without the key', async () => {
  const offline = await offlineAnswer(QUESTION);
  const cases: [string, OnlineFetch][] = [
    ['http_error', fakeFetch({ type: 'error', error: { type: 'authentication_error', message: KEY } }, 401).fetch],
    ['network_error', async () => { throw new Error(`failed with x-api-key ${KEY}`); }],
    ['network_error', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('not json'); } })],
    ['refusal', fakeFetch({ stop_reason: 'refusal', content: [] }).fetch],
    ['truncated', fakeFetch(reply(GOOD, 'max_tokens')).fetch],
    ['bad_response', fakeFetch(reply(GOOD, 'tool_use')).fetch],
    ['bad_response', fakeFetch({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sure! Here it is.' }] }).fetch],
    ['bad_response', fakeFetch(reply([{ text: 5, citations: [] }])).fetch],
    ['bad_response', fakeFetch(null).fetch],
  ];
  for (const [reason, fetch] of cases) {
    const result = await run(offline, fetch);
    assert.equal(result.reason, reason);
    assert.equal(result.answer, offline);
    assert.ok(!JSON.stringify(result).includes(KEY), reason);
    if (reason === 'http_error') assert.equal(result.status, 401);
  }
});

test('the timeout ends the wait even if the transport ignores the abort signal', async () => {
  const offline = await offlineAnswer(QUESTION);
  let signal: AbortSignal | undefined;
  const started = performance.now();
  const result = await run(offline, (_url, init) => {
    signal = init.signal;
    return new Promise(() => {});
  }, { timeoutMs: 30 });
  assert.equal(result.reason, 'timeout');
  assert.equal(result.answer, offline);
  assert.equal(signal!.aborted, true);
  assert.ok(performance.now() - started < 2000);

  const slowBody = await run(offline, async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }), { timeoutMs: 30 });
  assert.equal(slowBody.reason, 'timeout');

  const controller = new AbortController();
  const cancelled = run(offline, (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted')));
  }), { signal: controller.signal });
  controller.abort();
  assert.equal((await cancelled).reason, 'cancelled');
});

test('a reply that adds, drops or twists anything falls back to the offline answer', async () => {
  const offline = await offlineAnswer(QUESTION);
  const [first, caveat] = GOOD as [typeof GOOD[0], typeof GOOD[0]];
  const say = (text: string) => ({ text, citations: ['E1'] });
  for (const [check, sentences] of [
    ['unsupported_word', [first, caveat, say('It is safe to swim there.')]],
    ['unsupported_word', [say('Yes, Cape Aksu is a rocky cape on the Caspian Sea.'), caveat]],
    ['unsupported_word', [say('Cape Aksu is a rocky cape near the Caspian Sea.'), caveat]],
    ['unsupported_word', [first, say('Whether the road is open is unverified.')]],
    ['unsupported_number', [say('Cape Aksu is a rocky cape on the Caspian Sea, 12 km.'), caveat]],
    ['caveat_changed', [first]],
    ['evidence_dropped', [caveat]],
    ['evidence_dropped', [say('Cape Aksu is a cape on the Caspian Sea.'), caveat]],
    ['caveat_changed', [{ text: first.text, citations: ['E1'] }, say('It is a rocky cape.')]],
    ['unsupported_word', [first, say('The road is open, whether verified is not.')]],
    ['unsupported_word', [first, caveat, say('The rocky cape is not on the Caspian Sea.')]],
    // Words of the copied caveat cannot make a second, affirmative sentence.
    ['unsupported_word', [first, caveat, say('The road is open.')]],
    ['unsupported_word', [say('Whether the road is open is not verified, but the road is open.'), first]],
    ['unknown_citation', [{ text: first.text, citations: ['E7'] }, caveat]],
    ['unknown_citation', [{ text: first.text, citations: [] }, caveat]],
    ['markup', [say('**Cape Aksu** is a rocky cape on the Caspian Sea.'), caveat]],
    ['sentence_shape', [say('Cape Aksu, a rocky cape on the Caspian Sea?'), caveat]],
    ['sentence_count', []],
  ] as const) {
    const result = await run(offline, fakeFetch(reply(sentences)).fetch);
    assert.equal(result.source, 'offline', JSON.stringify(sentences));
    assert.equal(result.check, check, JSON.stringify(sentences));
    assert.equal(result.answer, offline);
  }
});

test('Russian and Kazakh replies may inflect words but not negate them', async () => {
  const ru = await offlineAnswer('Расскажи про мыс Аксу', 'ru');
  const good = await run(ru, fakeFetch(reply([
    { text: 'Мыс Аксу — это скалистый мыс на Каспийском море.', citations: ['E1'] },
    { text: 'Открыта ли дорога, не подтверждено.', citations: ['E1'] },
  ])).fetch);
  assert.equal(good.source, 'online', `${good.reason} ${good.check}`);
  const dropped = await run(ru, fakeFetch(reply([
    { text: 'Мыс Аксу — это скалистый мыс на Каспийском море.', citations: ['E1'] },
    { text: 'Дорога открыта, подтверждено.', citations: ['E1'] },
  ])).fetch);
  assert.equal(dropped.source, 'offline');

  const kk = await offlineAnswer('Ақсу мүйісі туралы айтып бер', 'kk');
  const affirmed = await run(kk, fakeFetch(reply([
    { text: 'Ақсу мүйісі — Каспий теңізіндегі жартасты мүйіс.', citations: ['E1'] },
    { text: 'Жолдың ашықтығы расталған.', citations: ['E1'] },
  ])).fetch);
  assert.equal(affirmed.check, 'unsupported_word');
  const kept = await run(kk, fakeFetch(reply([
    { text: 'Ақсу мүйісі — Каспий теңізіндегі жартасты мүйіс.', citations: ['E1'] },
    { text: 'Жолдың ашықтығы расталмаған.', citations: ['E1'] },
  ])).fetch);
  assert.equal(kept.source, 'online', `${kept.reason} ${kept.check}`);
});

test('calculations and rules are copied exactly, and missing-data notices are added by the app', async () => {
  const question = 'How do I get to Mount Bokty? Tell me about Cape Aksu? Is there a toilet there?';
  const offline = await offlineAnswer(question);
  assert.deepEqual([...offline.citations].sort(), ['calc:T1#route', 'kb:place:cape#description']);
  let sent: { evidence: { id: string; copy_exactly: boolean; text: string }[] } | undefined;
  const answerWith = (change: (text: string) => string): OnlineFetch => async (_url, init) => {
    sent = JSON.parse(JSON.parse(init.body).messages[0].content);
    const route = sent!.evidence.find(item => item.copy_exactly)!;
    const cape = sent!.evidence.find(item => !item.copy_exactly)!;
    for (const secret of ['node-secret', 'edge-secret', 'T1', 'kb:place', 'example.invalid']) {
      assert.ok(!init.body.includes(secret), secret);
    }
    return {
      ok: true, status: 200,
      json: async () => reply([
        { text: GOOD[0]!.text, citations: [cape.id] }, { text: GOOD[1]!.text, citations: [cape.id] },
        { text: change(route.text), citations: [route.id] },
      ]),
    };
  };
  const result = await run(offline, answerWith(text => text), {}, question);
  assert.equal(result.source, 'online', `${result.reason} ${result.check}`);
  assert.match(result.answer.answer, /42\.5 km/u);
  assert.match(result.answer.answer, /Verified information is missing/u);
  assert.deepEqual(result.answer.citations, offline.citations);
  assert.deepEqual(result.answer.missing, offline.missing);
  const changed = await run(offline, answerWith(text => text.replace('42.5', '24.5')), {}, question);
  assert.equal(changed.check, 'verbatim_changed');
  assert.equal(changed.answer, offline);
});

test('facts of two places stay in separate sentences', () => {
  const unit = (id: string, placeId: string, text: string): Unit =>
    ({ id, text, citations: [`kb:place:${placeId}#description`], rephrasable: { placeId, names: [] } });
  const units = [unit('E1', 'a', 'A striped mountain.'), unit('E2', 'b', 'A rocky cape.')];
  assert.equal(groundingProblem([{ text: 'A striped rocky mountain cape.', citations: ['E1', 'E2'] }], units, 'en'), 'places_mixed');
  assert.equal(groundingProblem([{ text: 'A striped mountain.', citations: ['E1'] }], units, 'en'), 'evidence_unused');
});

test('one sentence cannot combine the words of two evidence clauses', () => {
  const units: Unit[] = [{
    id: 'E1', text: 'A rocky cape on the sea. The access road is gravel.', citations: ['kb:place:a#description'],
    rephrasable: { placeId: 'a', names: ['Cape Aksu'] },
  }];
  const check = (...texts: string[]) => groundingProblem(texts.map(text => ({ text, citations: ['E1'] })), units, 'en');
  assert.equal(check('The access road is gravel.', 'It is a rocky cape on the sea.'), null);
  assert.equal(check('Cape Aksu is a rocky cape on the sea.', 'The access road is gravel.'), null);
  assert.equal(check('A gravel cape on the sea.', 'The access road is rocky.'), 'unsupported_word');
  assert.equal(check('A rocky cape on the sea.', 'Cape Aksu.'), 'evidence_dropped');
});

test('copying the evidence always passes, for every description in the knowledge base', () => {
  const kb = readFileSync(join(import.meta.dirname, '../../../data/kb/places.jsonl'), 'utf8')
    .split(String.fromCharCode(10)).filter(line => line.trim()).map(line => JSON.parse(line) as AskKbPlace);
  let checked = 0;
  for (const place of kb) {
    for (const lang of ['en', 'ru', 'kk'] as const) {
      const evidence = readField(place, 'description', lang);
      if (!evidence) continue;
      const unit: Unit = {
        id: 'E1', text: evidence.text, citations: evidence.citations,
        rephrasable: { placeId: place.id, names: [place.names[lang]!] },
      };
      const pieces = evidence.text.split(/(?<=[.!?;])\s+/u);
      for (const sentences of [[evidence.text], pieces]) {
        const problem = groundingProblem(sentences.map(text => ({ text, citations: ['E1'] })), [unit], lang);
        // A question mark in a KB text would be refused, which only costs the online phrasing.
        assert.ok(problem === null || evidence.text.includes('?'), `${place.id} ${lang} ${problem} ${evidence.text}`);
      }
      checked++;
    }
  }
  assert.ok(checked > 800, String(checked));
});

test('tense words and new negations are claims, not connectives', () => {
  const units: Unit[] = [{
    id: 'E1', text: 'Note the museum is open.', citations: ['kb:place:a#description'],
    rephrasable: { placeId: 'a', names: ['Museum'] },
  }];
  const check = (text: string) => groundingProblem([{ text, citations: ['E1'] }], units, 'en');
  assert.equal(check('Note: the museum is open.'), null);
  assert.equal(check('Note the museum was open.'), 'unsupported_word');
  assert.equal(check('Note the museum is not open.'), 'unsupported_word');
  assert.equal(check('Note the museum is opened.'), 'unsupported_word');
});

test('a destination cited by a calculation and described in the same answer stays complete', async () => {
  const station: AskKbPlace = {
    id: 'fuel', type: 'fuel_station', names: { en: 'Station Nine' }, aliases: [], sources,
    fields: { description: field('A mapped fuel station beside the highway.', 'АЗС.', 'ЖҚС.') },
  };
  const record = { ref: 'calc:Q1#nearest_fuel' as const, values: { place_id: 'fuel', distance_km: 7 } };
  const all = [...places, station];
  const question = 'Where is the nearest fuel? Tell me about Station Nine';
  const [offline] = await answerQuestions([{ qid: 'Q1', lang: 'en', question }], {
    places: all,
    calculate: ({ intent }) => intent !== 'nearest_fuel' ? null :
      { citation: record.ref, record, facts: { intent, place_id: 'fuel', distance_km: 7 } },
  });
  assert.deepEqual([...offline!.citations].sort(), ['calc:Q1#nearest_fuel', 'kb:place:fuel#description']);
  const echo: OnlineFetch = async (_url, init) => {
    const { evidence } = JSON.parse(JSON.parse(init.body).messages[0].content) as { evidence: { id: string; text: string }[] };
    assert.equal(evidence.length, 2);
    return { ok: true, status: 200, json: async () => reply(evidence.map(item => ({ text: item.text, citations: [item.id] }))) };
  };
  const result = await rephraseOnline({ question, offline: offline!, places: all, calculations: [record] }, options(echo));
  assert.equal(result.source, 'online', `${result.reason} ${result.check}`);
  assert.equal(result.answer.answer, offline!.answer);
});

test('word forms and numbers are compared conservatively', () => {
  for (const [a, b, lang] of [
    ['море', 'моря', 'ru'], ['каспийском', 'каспийский', 'ru'], ['mosques', 'mosque', 'en'], ['мүйісі', 'мүйіс', 'kk'],
    ['теңізіндегі', 'теңіз', 'kk'],
  ] as const) assert.ok(sameForm(a, b, lang), `${a} ${b}`);
  for (const [a, b, lang] of [
    ['safe', 'unsafe', 'en'], ['north', 'south', 'en'], ['расталған', 'расталмаған', 'kk'], ['соль', 'сорок', 'ru'],
    ['close', 'closed', 'en'], ['not', 'note', 'en'], ['кел', 'келме', 'kk'], ['бар', 'барма', 'kk'],
    ['открыта', 'закрыта', 'ru'], ['before', 'after', 'en'],
  ] as const) assert.ok(!sameForm(a, b, lang), `${a} ${b}`);
  assert.deepEqual(numbers('17 078 and 17,078; 12,5 km at 14:05'), ['17078', '17078', '12.5', '14:05']);
});

test('the offline pipeline and the competition CLI never load the online module', () => {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, target] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+\.ts)'/gu)) {
      visit(join(file, '..', target!));
    }
  };
  visit(join(import.meta.dirname, 'index.ts'));
  assert.ok(seen.size > 5);
  assert.deepEqual([...seen].filter(file => /online/u.test(file)), []);
  const cli = join(import.meta.dirname, '../../../apps/cli/src');
  for (const name of readdirSync(cli, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts'))) {
    assert.ok(!/online-llm|api\.anthropic\.com/u.test(readFileSync(join(cli, name), 'utf8')), name);
  }
});

test('the names of a route\'s ends stay on the device and are shown again', async () => {
  const record = { ref: routeRecord.ref, values: { ...routeRecord.values, from_place_id: 'hill', to_place_id: 'cape' } };
  const question = 'How do I get there? Tell me about Cape Aksu?';
  const [offline] = await answerQuestions(
    [{ qid: 'Q1', lang: 'en', question, context: { trip_id: 'T1', node: 'node-secret-1', target: 'node-secret-2' } }],
    {
      places, calculate: ({ intent }) => intent !== 'route_howto' ? null : {
        citation: record.ref, record,
        facts: { intent, distance_km: 42.5, drive_min: 61, from_place_id: 'hill', to_place_id: 'cape' },
      },
    });
  assert.match(offline!.answer, /Mount Bokty → Cape Aksu\. /u);
  let body = '';
  const result = await rephraseOnline({ question, offline: offline!, places, calculations: [record] }, options(
    async (_url, init) => {
      body = init.body;
      const { evidence } = JSON.parse(JSON.parse(init.body).messages[0].content) as
        { evidence: { id: string; copy_exactly: boolean; text: string }[] };
      const route = evidence.find(item => item.copy_exactly)!;
      const cape = evidence.find(item => !item.copy_exactly)!;
      return {
        ok: true, status: 200,
        json: async () => reply([
          { text: route.text, citations: [route.id] },
          { text: GOOD[0]!.text, citations: [cape.id] }, { text: GOOD[1]!.text, citations: [cape.id] },
        ]),
      };
    }));
  assert.equal(result.source, 'online', `${result.reason} ${result.check}`);
  assert.ok(body && !body.includes('→') && !body.includes('Mount Bokty'), body);
  assert.match(result.answer.answer, /^Mount Bokty → Cape Aksu\. The route is 42\.5 km/u);
});
