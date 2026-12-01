import type { AiCalcIntent, AiIntent, AiIntentResult, AiLanguage } from '@remiel/contracts/ai-runtime';
import { asksDescription, asksMembers } from './describe.ts';
import { acceptEvidence, readCalculation, readField, rephrase } from './evidence.ts';
import { NEARBY_OF_CALC, STEPPE_RECORD, TRIP_SAFETY_FIELDS, generalAnswer, nearMeCue, planFields, tripSafetyCue } from './facts.ts';
import type { Evidence } from './evidence.ts';
import { createNameIndex } from './fuzzy.ts';
import { buildGazetteer } from './gazetteer.ts';
import type { LinkedEntity } from './gazetteer.ts';
import {
  ALL_INTENTS, CALC_INTENTS, UNAVAILABLE_INTENTS, classifyWithLlm, createKnn, intentGates, lexiconIntents,
} from './intent.ts';
import { detectLanguage } from './normalize.ts';
import { createRetriever } from './retrieve.ts';
import type { RetrievalMode } from './retrieve.ts';
import { resolveRouteEnds } from './route-ends.ts';
import { missingText, templateStatus, topicOf } from './templates.ts';
import type { Missing as MissingLabel } from './templates.ts';
import type { AnswerSignals, AskAnswer, AskContext, AskKbPlace, AskQuestion, AskTrace } from './types.ts';

export type {
  AnswerCalibration, AnswerSignals, AskAnswer, AskCalculationContext, AskCalculationResult,
  AskCalculator, AskContext, AskKbField, AskKbPlace, AskLocation, AskQuestion, AskTrace, CalcPart, DenseIndex,
} from './types.ts';
export { buildDenseIndex } from './retrieve.ts';
export { buildIntentIndex } from './intent.ts';
export { calibrationKey } from './evidence.ts';
export { detectLanguage } from './normalize.ts';
// Building blocks for the mobile app's offline chat: the same entity linking, retrieval and
// source-trust rules as `ask`, used to collect cited notes for a local model.
export { createRetriever } from './retrieve.ts';
export { buildGazetteer } from './gazetteer.ts';
export { readField } from './evidence.ts';
export { lexicalTokens } from './normalize.ts';

export type AskAblation = 'B0' | 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6';

type Missing = AiIntent | 'place' | 'question' | 'malformed';
/** `label` words the refusal more precisely than the reported key; `topic` repeats what was asked, in the user's words. */
type MissingEntry = { key: Missing; place?: AskKbPlace; label?: MissingLabel; topic?: string };
type Clause = { text: string; entities: ReturnType<ReturnType<typeof buildGazetteer>> };

/** A distance guess may only narrow retrieval; a by-ear match is answered like an inflected name. */
const weak = (match: LinkedEntity) => match.method === 'fuzzy' && !match.sound;
const signalMethod = (match: LinkedEntity) => match.sound ? 'stem' : match.method;

const conjunction =/\s+(?:and|also|и|а также|және|сондай-ақ)\s+/giu;
const punctuation = /[?;!\n]+/g;
const startCue = /(?<!\p{L})(?:из|от|from)(?!\p{L})|\p{L}{3,}(?:дан|ден|тан|тен)(?!\p{L})/iu;
const isRoute = ({ intent }: AiIntentResult) => intent === 'route_howto' || intent === 'sunset_eta';

// "The UNESCO property <name>" only labels the place; it does not ask about its protection status.
const label = /(?:объект(?:а|е|у|ом)?\s+юнеско|unesco\s+(?:property|site))\s*[«“"]?\s*$/iu;

function withoutEntity(text: string, matches: readonly LinkedEntity[]): string {
  let masked = text;
  for (const { span } of matches) {
    const found = span && label.exec(text.slice(0, span[0]));
    if (found) masked = masked.slice(0, found.index) + ' '.repeat(found[0].length) + masked.slice(found.index + found[0].length);
  }
  for (const { span, parts } of [...matches].reverse()) {
    for (const [start, end] of [...(parts ?? (span ? [span] : []))].reverse()) {
      masked = masked.slice(0, start) + ' '.repeat(end - start) + masked.slice(end);
    }
  }
  return masked;
}

/** "Can we swim there? Blue Bay": a bare place name is the subject of its neighbour, not a request to describe it. */
function joinBareNames(segments: readonly string[], link: ReturnType<typeof buildGazetteer>): string[] {
  const joined: string[] = [];
  let leading = '';
  for (const segment of segments) {
    const { matches } = link(segment, undefined, false);
    const bare = matches.some(({ span }) => span) && !/\p{L}/u.test(withoutEntity(segment, matches));
    if (!bare) {
      joined.push(`${leading}${segment}`);
      leading = '';
    } else if (joined.length) joined[joined.length - 1] += ` ${segment}`;
    else leading += `${segment} `;
  }
  // A question made of names only stays as it is.
  return joined.length ? joined : [...segments];
}

function splitQuestion(text: string, link: ReturnType<typeof buildGazetteer>): string[] {
  const sentences = text.split(punctuation).map(value => value.trim()).filter(Boolean);
  return joinBareNames(sentences, link).flatMap(segment => {
    const clauses: string[] = [];
    const entities = link(segment, undefined, false).matches;
    let start = 0;
    for (const found of segment.matchAll(conjunction)) {
      const boundary = found.index!;
      const end = boundary + found[0]!.length;
      if (entities.some(({ span }) => span && boundary >= span[0] && end <= span[1])) continue;
      const left = segment.slice(start, boundary);
      const right = segment.slice(end);
      // "From A to B and on to C, how long?" is one route question.
      if (startCue.test(left) && !lexiconIntents(left).length && lexiconIntents(right).some(isRoute)) continue;
      if ((!lexiconIntents(left).length && !lexiconIntents(right).length) ||
          (!lexiconIntents(right).length && !/^(who|what|how|when|where|is|are|кто|что|где|как|когда|қандай|қайда|қанша)\s/iu.test(right))) continue;
      clauses.push(left);
      start = end;
    }
    clauses.push(segment.slice(start));
    return clauses;
  }).map(value => value.trim()).filter(Boolean);
}

// Static KB fields cannot answer for a moment in time. Calculations, rules and contacts are unaffected.
const liveCue = /(?<!\p{L})(?:right now|currently|at the moment|today|tonight|tomorrow|yesterday|this (?:week|morning|evening)|real[- ]?time|сейчас|сегодня|завтра|вчера|на данный момент|в данный момент|қазір|бүгін|ертең|кеше|казир|бугин|ертен|qazir|bugin|erten)(?!\p{L})/iu;
const timeBound: ReadonlySet<AiIntent> = new Set<AiIntent>([
  'hours', 'status', 'water', 'fuel', 'medical', 'safety', 'access', 'price', 'coverage', 'description', 'accommodation',
]);

const informationRequest = /tell (?:me|us)|information|details|расскаж|информаци|сведени|туралы|жайлы|жөнінде/iu;
const bareNumber = /^[^\p{L}\p{N}]*(?:номер|нөмір[іы]?|(?:phone\s+)?number)[^\p{L}\p{N}]*$/iu;
/** "Какой номер экстренной службы в Казахстане?": the organisation's name plus a word for a phone number. */
const numberWord = /(?<!\p{L})(?:номер\p{L}*|телефон\p{L}*|нөмір\p{L}*|numbers?|phones?)(?!\p{L})/iu;
// "The nearest water" asks where to go. Without such wording a kNN guess about a named place is about that place.
const whereabouts = /where|near|clos|где|ближ|рядом|поблиз|недалеко|куда|қайда|кайда|жақын|жакын|маң|qaida|kaida|jaqyn|zhakyn/iu;

const facets: Partial<Record<AiIntent, readonly { question: RegExp; evidence: RegExp }[]>> = {
  rules: [
    { question: /фото|фотограф|суретке|photograph|photos|pictures/iu, evidence: /фото|съ[её]м|сурет|photograph|photos|pictures/iu },
    { question: /надеть|одев|дресс|киім|киін|dress|wear/iu, evidence: /одежд|одева|платок|плеч|киім|киін|орамал|cloth|dress|wear|headscarf/iu },
  ],
  access: [
    // A note about the area is not a statement about the road surface.
    { question: /road (?:condition|surface)|surface|paved|asphalt|покрыти|асфальт|грунтов|состояни|жол жабын|жол жағдай|төсем/iu,
      evidence: /paved|asphalt|gravel|dirt road|surface|асфальт|грунт|покрыти|жабын|төсем|топырақ/iu },
    // Whether an ordinary car can get there is answered only by a text that speaks about the surface or such cars.
    { question: /легков|внедорожник|жеңіл\s+(?:көлік|машина)|passenger car|sedan|4x4|4wd|four.wheel/iu,
      evidence: /легков|жеңіл автомобиль|passenger car|asphalt|асфальт/iu },
  ],
  contacts: [
    { question: /телефон|куда звон|нөмір|phone|number to call/iu, evidence: /(?:\d[\s()+-]*){3}/u },
  ],
};

function coversQuestion(
  place: AskKbPlace, intent: AiIntent, question: string, lang: AiLanguage, field: string = intent,
): boolean {
  const constraints = facets[intent];
  if (!constraints) return true;
  const value = place.fields[field];
  const text = value?.text[lang] ?? '';
  return constraints.every(({ question: cue, evidence }) => !cue.test(question) || evidence.test(text));
}

function output(
  question: AskQuestion, lang: AiLanguage, evidence: readonly Evidence[], missing: readonly MissingEntry[], text?: string,
): AskAnswer {
  const gaps = [...new Set(missing.map(item => missingText(lang, item.label ?? item.key, item.place?.names[lang], item.topic)))];
  return {
    qid: question.qid,
    answer: [text ?? evidence.map(item => item.text).join(' '), ...gaps].filter(Boolean).join(' '),
    citations: [...new Set(evidence.flatMap(item => item.citations))],
    abstained: evidence.length === 0,
    lang,
    missing: [...new Set(missing.map(({ key, place }) => place ? `${place.id}#${key}` : key))],
    warnings: typeof question.question === 'string' && question.question.trim() ? [] :
      [{ code: 'missing_question', path: 'question', message: gaps[0] ?? '' }],
  };
}

function createPipeline(ctx: AskContext, ablation: AskAblation) {
  const places = ctx.places ?? [];
  const byId = new Map(places.map(place => [place.id, place]));
  const link = buildGazetteer(places);
  const experiment = ctx.mode === 'experiment';
  const dense = ctx.features?.['ai.dense'] === false ? undefined : ctx.embedder;
  const llm = experiment && ctx.features?.['ai.llm'] === true && ablation === 'B6' ? ctx.llm : undefined;
  const retrievalMode: RetrievalMode = ablation === 'B0' ? 'keywords' : ablation === 'B1' ? 'bm25' :
    ablation === 'B2' ? 'dense' : 'hybrid';
  const normalized = ablation === 'B4' || ablation === 'B5' || ablation === 'B6';
  const calibrated = ablation === 'B5' || ablation === 'B6';
  const retrieval = createRetriever(places, {
    embedder: dense, denseIndex: ctx.denseIndex, normalized, signal: ctx.signal,
    onDenseError: error => ctx.onRuntimeError?.('dense', error),
  });
  const gate = ctx.intentGate ?? (dense && intentGates[dense.modelId]);
  const intentIndex = dense && ctx.denseIndex?.modelId === dense.modelId && ctx.denseIndex.dimensions === dense.dimensions ?
    ctx.denseIndex.intents : undefined;
  let knn = dense && gate && normalized ? createKnn(dense, gate, intentIndex, ctx.signal, ctx.intentExamples) : undefined;

  return async function answer(question: AskQuestion): Promise<AskAnswer> {
    ctx.signal?.throwIfAborted();
    const text = typeof question.question === 'string' ? question.question.normalize('NFC').trim() : '';
    const linked = normalized ? link(text, question.context) : { matches: [], ambiguous: false };
    const lang = detectLanguage(text, question.lang, linked.matches);
    const trace: AskTrace = { qid: question.qid, lang, templateStatus: templateStatus[lang], entities: linked.matches, intents: [], ranked: [], candidates: [] };
    const intents: AiIntentResult[] = [];
    const ranked: AskTrace['ranked'][number][] = [];
    const found: Evidence[] = [];
    const gaps: MissingEntry[] = [];
    const calcRefs = new Set<string>();
    let llmBudget: AbortSignal | undefined;
    function llmSignal() {
      if (llmBudget) return llmBudget;
      const timeout = AbortSignal.timeout(8000);
      return llmBudget = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
    }

    function consider(evidence: Evidence, signals: AnswerSignals) {
      const accepted = !calibrated || acceptEvidence(signals, ctx.calibration);
      for (const citation of evidence.citations) trace.candidates.push({ citation, signals, accepted });
      if (!accepted) return false;
      if (evidence.calculation && !calcRefs.has(evidence.calculation.citation)) {
        calcRefs.add(evidence.calculation.citation);
        ctx.onCalculation?.(evidence.calculation);
      }
      if (!found.some(item => item.text === evidence.text && item.citations.join(' ') === evidence.citations.join(' '))) found.push(evidence);
      return true;
    }
    async function runRetrieval(query: string, entities: Clause['entities'], field?: string) {
      const scope = entities.ambiguous ? undefined : new Set(entities.matches.map(({ placeId }) => placeId));
      const hits = await retrieval(query, lang, retrievalMode, scope, field);
      ranked.push(...hits.slice(0, 10));
      return hits[0];
    }
    async function classify(clause: Clause): Promise<AiIntentResult[]> {
      const intentText = withoutEntity(clause.text, clause.entities.matches.filter(match => !weak(match)));
      let lexical = lexiconIntents(intentText);
      // With a linked place, `description` is decided by what the whole clause asks, not by one phrase in it.
      const subjects = clause.entities.matches.filter(match => !weak(match));
      const linkedPlaces = subjects.map(match => byId.get(match.placeId)!);
      // "Which sites are in the UNESCO series?" asks what the series consists of, not for its heritage status.
      const members = asksMembers(clause.text, linkedPlaces) &&
        lexical.every(({ intent }) => intent === 'description' || intent === 'heritage');
      if (linkedPlaces.length && (members || lexical.every(({ intent }) => intent === 'description'))) {
        const rest = withoutEntity(clause.text, subjects);
        if (linkedPlaces.every(place => asksDescription(rest, place))) return [{ intent: 'description', method: 'lexicon' }];
        lexical = [];
      }
      if (lexical.length) return lexical;
      // "МЧС Мангистау" is itself the organisation's name, so only "номер" is left to say what is asked.
      if (linkedPlaces.length && linkedPlaces.every(place => place.type === 'organization' && place.fields['contacts']) &&
          (bareNumber.test(withoutEntity(clause.text, subjects)) || numberWord.test(withoutEntity(clause.text, subjects)))) {
        return [{ intent: 'contacts', method: 'lexicon' }];
      }
      if (knn) {
        try {
          const inferred = await knn(intentText.trim() || clause.text);
          // "Tell me more about X" asks for facts about X, never for a route or another calculation.
          const misread = inferred && ((inferred.intent === 'description' && linkedPlaces.length) ||
            (linkedPlaces.length && CALC_INTENTS.has(inferred.intent) && informationRequest.test(clause.text)) ||
            (linkedPlaces.length && inferred.intent.startsWith('nearest_') && !whereabouts.test(clause.text)));
          if (inferred && !misread) return [inferred];
        } catch (error) {
          ctx.signal?.throwIfAborted();
          ctx.onRuntimeError?.('dense', error);
          knn = undefined;
        }
      }
      if (llm) {
        try {
          const inferred = await classifyWithLlm(llm, clause.text, llmSignal());
          trace.llmIntentOutcome = inferred ? 'classified' : 'unknown';
          if (inferred) return [inferred];
        } catch (error) {
          ctx.signal?.throwIfAborted();
          ctx.onRuntimeError?.('llm', error);
          trace.llmIntentOutcome = 'unavailable';
        }
      }
      return [];
    }
    /** Cites the fields that answer `intent` about `place`; otherwise records what is missing. */
    function answerAbout(
      place: AskKbPlace, intent: AiIntent, clause: Clause, method: AiIntentResult['method'], entity: AnswerSignals['entity'],
    ) {
      const own = clause.entities.matches.filter(match => match.placeId === place.id);
      // "Where can I rent a drone there and what does it cost?": a clause that names no place of its own gets its
      // "it" from the rest of the question, so the whole question has to be about the visit.
      const rest = own.some(match => match.span) ? withoutEntity(clause.text, own) :
        withoutEntity(text, linked.matches.filter(match => match.placeId === place.id));
      const plan = planFields(intent, place, clause.text, rest, lang);
      let answered = false;
      for (const field of plan.fields) {
        const evidence = coversQuestion(place, intent, clause.text, lang, field) ? readField(place, field, lang) : undefined;
        if (evidence && consider(evidence, { entity, intent: method, evidence: evidence.kind })) answered = true;
      }
      // "Is it safe to drive there alone?" with no safety notes for the place: the way there, its signal and the
      // general steppe advice answer what is known, and the missing site-specific safety data is said too.
      if (!answered && intent === 'safety' && tripSafetyCue.test(clause.text)) {
        const steppe = place.id === STEPPE_RECORD ? undefined : byId.get(STEPPE_RECORD);
        const notes = [...TRIP_SAFETY_FIELDS.map(field => readField(place, field, lang)), steppe && readField(steppe, 'safety', lang)];
        for (const evidence of notes) {
          if (evidence && consider(evidence, { entity, intent: method, evidence: evidence.kind })) answered = true;
        }
        if (answered) {
          gaps.push({ key: intent, place });
          return;
        }
      }
      if (!answered) gaps.push({ key: intent, place });
      else if (plan.alsoMissing) gaps.push({ key: plan.alsoMissing, place });
    }
    type RouteRequest = {
      targetPlace?: AskKbPlace; originPlace?: AskKbPlace; match?: LinkedEntity; noDestination: boolean;
    };
    /** The two ends of a route question, or why it cannot be answered. */
    function routeRequest(clause: Clause): RouteRequest | { gap: 'place' | 'route' | 'destination' } {
      let ends = resolveRouteEnds(clause.text, lang, link, byId);
      // "From Aktau to Bozzhyra. How long is the drive?" names both ends outside the asking sentence.
      if (!ends.named && clause.text !== text) ends = resolveRouteEnds(text, lang, link, byId);
      const target = question.context?.target || undefined;
      if (ends.blocked === 'place' || (ends.sharedName && !target)) return { gap: 'place' };
      if (ends.blocked === 'origin') return { gap: 'route' };
      // A preset target gives way only to a place the question calls the destination.
      const spoken = ends.destination && (!target || ends.marked) ? ends.destination : undefined;
      const originPlace = ends.origin ? byId.get(ends.origin.placeId) : undefined;
      const targetPlace = spoken ? byId.get(spoken.placeId) : target ? byId.get(target) : undefined;
      if (!spoken && ends.unknownDestination && !(target && namesTarget(ends.unknownDestination, target))) {
        return { gap: 'destination' };
      }
      const start = originPlace?.graph?.node_id ?? question.context?.node;
      const finish = targetPlace ? targetPlace.graph?.node_id : target;
      // The traveller's own position, or the start they named, is never where they asked to go.
      if (finish && finish === start) return { gap: 'destination' };
      // The calculator refuses an end without a road node; it never swaps in another point.
      return { targetPlace, originPlace, match: spoken, noDestination: !spoken && !target };
    }
    /** Whether a word the linker did not accept is still part of the preset target's name. */
    function namesTarget(word: string, target: string): boolean {
      const known = places.filter(place => place.id === target || place.graph?.node_id === target);
      return createNameIndex(known.map(place => ({
        id: place.id, names: [...Object.values(place.names), ...place.aliases].map(name => name ?? ''),
      })))(word).length > 0;
    }
    async function calculate(
      intent: AiCalcIntent, method: AiIntentResult['method'],
      ends: { targetPlace?: AskKbPlace; originPlace?: AskKbPlace }, match?: LinkedEntity, label?: MissingLabel,
    ) {
      const calculated = await ctx.calculate?.({ intent, question, ...ends });
      const evidence = calculated?.facts.intent === intent ? readCalculation(calculated, question, lang, byId) : undefined;
      const entity = match ? signalMethod(match) : 'none';
      if (!evidence || !consider(evidence, { entity, intent: method, evidence: evidence.kind })) {
        gaps.push({ key: intent, ...(label ? { label } : {}) });
      }
    }
    async function answerIntent(clause: Clause, result: AiIntentResult) {
      const { intent, method } = result;
      const { matches, ambiguous } = clause.entities;
      if (intent === 'route_howto' || intent === 'sunset_eta') {
        const request = routeRequest(clause);
        if ('gap' in request) {
          gaps.push(request.gap === 'place' ? { key: 'place' } :
            { key: intent, ...(request.gap === 'destination' ? { label: 'destination' as const } : {}) });
          return;
        }
        const { match, noDestination, ...ends } = request;
        await calculate(intent, method, ends, match, noDestination ? 'destination' : undefined);
        return;
      }
      if (CALC_INTENTS.has(intent)) {
        const explicitTarget = question.context?.target;
        const match = !ambiguous && !clause.entities.rivalTown && matches.length === 1 && !weak(matches[0]!) ?
          matches[0] : undefined;
        const targetPlace = explicitTarget ? byId.get(explicitTarget) : match ? byId.get(match.placeId) : undefined;
        // "The nearest fuel to Shopan-Ata" is not the nearest to wherever the traveller is now.
        const around = NEARBY_OF_CALC[intent];
        const named = match?.span && !explicitTarget ? byId.get(match.placeId) : undefined;
        if (around && named?.fields[around] && !nearMeCue.test(clause.text) &&
            named.graph?.node_id !== question.context?.node) {
          const evidence = readField(named, around, lang);
          if (evidence && consider(evidence, { entity: signalMethod(match!), intent: method, evidence: evidence.kind })) return;
        }
        await calculate(intent as AiCalcIntent, method, { targetPlace }, match);
        return;
      }
      if (UNAVAILABLE_INTENTS.has(intent)) {
        gaps.push({ key: intent, place: !ambiguous && matches.length === 1 ? byId.get(matches[0]!.placeId) : undefined });
        return;
      }
      if (ambiguous) {
        gaps.push({ key: 'place' });
        return;
      }
      if (timeBound.has(intent) && liveCue.test(clause.text)) {
        gaps.push({ key: intent, place: matches.length === 1 ? byId.get(matches[0]!.placeId) : undefined });
        return;
      }
      if (matches.length) {
        for (const match of matches) answerAbout(byId.get(match.placeId)!, intent, clause, method, signalMethod(match));
        return;
      }
      const hit = await runRetrieval(clause.text, clause.entities, intent);
      const place = hit && byId.get(hit.placeId);
      const evidence = place && coversQuestion(place, intent, clause.text, lang) ? readField(place, intent, lang) : undefined;
      if (!evidence || !consider(evidence, { entity: 'none', intent: method, evidence: evidence.kind })) gaps.push({ key: intent });
    }

    if (!text) gaps.push({ key: 'malformed' });
    else if (!normalized) {
      const hit = await runRetrieval(text, linked);
      const place = hit && byId.get(hit.placeId);
      const evidence = hit && place ? readField(place, hit.field, lang) : undefined;
      if (hit && evidence) consider(evidence, { entity: 'none', intent: 'retrieval', evidence: evidence.kind });
      else gaps.push({ key: 'question' });
    } else {
      for (const segment of splitQuestion(text, link)) {
        let entities = link(segment);
        if (!entities.matches.length && !entities.ambiguous) {
          entities = linked.ambiguous || linked.matches.length !== 1 ? link(segment, question.context) : linked;
          // A mention inherited from a different clause has no offsets in this clause.
          entities = { ...entities, matches: entities.matches.map(match => ({ ...match, span: null })) };
        }
        if (entities.matches.some(match => !weak(match))) {
          entities = { ...entities, matches: entities.matches.filter(match => !weak(match)) };
        }
        let clause = { text: segment, entities };
        let classified = await classify(clause);
        // Emergency numbers and steppe-travel advice belong to no place; the traveller's position does not name one.
        const spoken = entities.matches.some(match => match.method !== 'context' && match.span !== null &&
          byId.get(match.placeId)?.type !== 'organization');
        const general = generalAnswer(segment, classified, spoken || entities.ambiguous);
        const record = general && !entities.matches.some(match => match.span !== null) ? byId.get(general.placeId) : undefined;
        if (general && record) {
          clause = { text: segment, entities: { matches: [{ placeId: record.id, method: 'exact', span: null }], ambiguous: false } };
          classified = [{ intent: general.intent, method: classified[0]!.method }];
        }
        intents.push(...classified);
        if (classified.length) {
          for (const intent of classified) await answerIntent(clause, intent);
        } else {
          const hit = await runRetrieval(segment, entities);
          const place = hit && byId.get(hit.placeId);
          const evidence = hit && place && !entities.ambiguous ? readField(place, hit.field, lang) : undefined;
          const linkedHit = entities.matches.find(match => match.placeId === place?.id);
          const method = linkedHit ? signalMethod(linkedHit) : 'none';
          if (hit && evidence && consider(evidence, { entity: method, intent: 'retrieval', evidence: evidence.kind })) {
            if (ALL_INTENTS.has(hit.field as AiIntent)) intents.push({ intent: hit.field as AiIntent, method: 'retrieval' });
          } else {
            // A refusal may name only a place the user mentioned, never a retrieval guess.
            const named = entities.matches.length === 1 && !entities.ambiguous ? byId.get(entities.matches[0]!.placeId) : undefined;
            // "Is there an ATM at Beket-Ata?" says what is missing in the user's own words, not "which information".
            const topic = entities.ambiguous ? undefined : topicOf(withoutEntity(segment, entities.matches), lang);
            gaps.push({ key: entities.ambiguous ? 'place' : 'question', place: named, ...(topic ? { topic } : {}) });
          }
        }
      }
      // Retrieval metrics for explicitly linked questions are independent of the final answer path.
      if (ctx.onTrace && !ranked.length && experiment) await runRetrieval(text, linked);
      if (!found.length && !gaps.length) gaps.push({ key: 'question' });
    }
    let replacement: string | undefined;
    if (llm && found.length && lang !== 'kk') {
      try {
        const result = await rephrase(llm, text, found, llmSignal());
        trace.llmOutcome = result.outcome;
        replacement = result.text;
      } catch (error) {
        ctx.signal?.throwIfAborted();
        ctx.onRuntimeError?.('llm', error);
        trace.llmOutcome = 'unavailable';
      }
    }
    trace.intents = intents;
    trace.ranked = [...new Map(ranked.map(hit => [hit.citation, hit])).values()];
    ctx.onTrace?.(trace);
    return output(question, lang, found, gaps, replacement);
  };
}

export async function answerQuestions(records: readonly AskQuestion[], ctx: AskContext = {}): Promise<AskAnswer[]> {
  const experimentalLlm = ctx.mode === 'experiment' && ctx.features?.['ai.llm'] === true;
  const answer = createPipeline(ctx, experimentalLlm ? 'B6' : 'B5');
  const results: AskAnswer[] = [];
  for (const record of records) results.push(await answer(record));
  return results;
}

/** Research-only configurations retain the evidence source and suppress calibration before B5. */
export async function evaluateQuestions(records: readonly AskQuestion[], ctx: AskContext, ablation: AskAblation): Promise<AskAnswer[]> {
  const answer = createPipeline({ ...ctx, mode: 'experiment' }, ablation);
  const results: AskAnswer[] = [];
  for (const record of records) results.push(await answer(record));
  return results;
}
