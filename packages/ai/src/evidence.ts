import type { AiLanguage, LlmRuntime } from '@remiel/contracts/ai-runtime';
import { KB_FIELD_NAMES, KB_ID_RE } from '@remiel/contracts/kb';
import { DERIVED_FIELDS } from './facts.ts';
import { choiceGrammar } from './intent.ts';
import { kbCitation } from './retrieve.ts';
import { calculationText, fieldText } from './templates.ts';
import type {
  AnswerCalibration, AnswerSignals, AskCalculationResult, AskCitation, AskKbPlace, AskQuestion, RouteEndIds,
} from './types.ts';

const localTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?\+05:00$/;
const strongSources = new Set(['official', 'unesco', 'law']);
const knownFields = new Set<string>(KB_FIELD_NAMES);
const requiresStated = new Set(['rules', 'contacts', 'safety', 'access', 'permit', 'fuel', 'medical', 'water']);

export interface Evidence {
  text: string;
  alternative?: string;
  citations: readonly AskCitation[];
  kind: AnswerSignals['evidence'];
  calculation?: AskCalculationResult;
}

export function readField(place: AskKbPlace, field: string, lang: AiLanguage): Evidence | undefined {
  if (!KB_ID_RE.test(place.id) || !knownFields.has(field)) return undefined;
  const value = place.fields[field];
  const text = value?.text[lang]?.trim();
  const name = place.names[lang]?.trim();
  if (!value || !text || !name || !value.i18n[lang] || value.i18n[lang]?.status === 'disputed') return undefined;
  if (value.basis !== 'stated' && value.basis !== 'inferred') return undefined;
  const sources = value.source_ids.map(id => place.sources.find(source => source.id === id));
  if (!sources.length || sources.some(source => !source || !/^https?:\/\//i.test(source.url))) return undefined;
  const inferred = value.basis === 'inferred';
  const derived = inferred && DERIVED_FIELDS.has(field);
  if (inferred && (!value.method?.trim() || requiresStated.has(field))) return undefined;
  if ((field === 'rules' || field === 'contacts') &&
      !sources.some(source => source && strongSources.has(source.kind))) return undefined;
  // A derived field names its method and says what is not confirmed in its own first and last sentences.
  return {
    text: fieldText(lang, name, text, inferred && !derived),
    alternative: fieldText(lang, name, text, inferred && !derived, true),
    citations: [kbCitation(place.id, field)],
    kind: derived ? 'derived' : inferred ? 'inferred' : 'kb',
  };
}

export function readCalculation(
  result: AskCalculationResult, question: AskQuestion, lang: AiLanguage, places: ReadonlyMap<string, AskKbPlace>,
): Evidence | undefined {
  const owner = question.context?.trip_id ?? question.qid;
  const { facts } = result;
  const part = facts.intent === 'sunset_eta' || facts.intent === 'route_howto' ? 'route' :
    facts.intent === 'trip_risk' ? 'risk' : facts.intent;
  const base = `calc:${owner}#${part}`;
  const collision = !/\s/u.test(question.qid) && result.citation === `${base}:${question.qid}`;
  if (!owner || /[#\s]/u.test(owner) || (result.citation !== base && !collision) ||
      result.record?.ref !== result.citation || !result.record.values) return undefined;
  const citations: AskCitation[] = [result.citation];
  let name: string | undefined;
  if (facts.intent === 'sunset_eta') {
    if (!validTime(facts.arrival_at) ||
        !validTime(facts.sunset_at) || !Number.isFinite(facts.margin_min)) return undefined;
    const implied = (Date.parse(facts.sunset_at) - Date.parse(facts.arrival_at)) / 60000;
    if (Math.abs(implied - facts.margin_min) >= 0.5 + 1e-9) return undefined;
  } else if (facts.intent === 'route_howto') {
    if (!nonnegative(facts.distance_km) || !nonnegative(facts.drive_min) ||
        (facts.arrival_at !== undefined && !validTime(facts.arrival_at))) return undefined;
  } else if (facts.intent === 'trip_risk') {
    if (!['green', 'yellow', 'red'].includes(facts.risk)) return undefined;
  } else {
    const field = { nearest_fuel: 'fuel', nearest_water: 'water', nearest_medical: 'medical' }[facts.intent];
    const type = { nearest_fuel: 'fuel_station', nearest_water: 'water_source', nearest_medical: 'medical_facility' }[facts.intent];
    const place = places.get(facts.place_id);
    if (!nonnegative(facts.distance_km)) return undefined;
    if (!place && facts.intent === 'nearest_fuel' && facts.station_node) {
      // A station the trip lists without a KB record: named as the input names it, backed by the calculation only.
      name = facts.station_name?.trim() || {
        ru: `заправка в узле ${facts.station_node}`, kk: `${facts.station_node} түйініндегі жанармай бекеті`,
        en: `the fuel station at node ${facts.station_node}`,
      }[lang];
    } else {
      if (!place || place.type !== type) return undefined;
      name = place.names[lang];
      const kb = readField(place, field, lang) ?? readField(place, 'description', lang);
      if (!kb || !name?.trim()) return undefined;
      citations.push(...kb.citations);
    }
  }
  const ends = facts.intent === 'sunset_eta' || facts.intent === 'route_howto' ? endNames(lang, facts, places) : {};
  // When CORE supplies a projected fact in its sidecar, it must match the answer.
  const { intent: _intent, ...values } = facts;
  if (Object.entries(values).some(([key, value]) =>
    Object.hasOwn(result.record.values, key) && result.record.values[key] !== value)) return undefined;
  return { text: calculationText(lang, facts, name, ends), citations, kind: 'calculation', calculation: result };
}

export function endNames(
  lang: AiLanguage, ids: RouteEndIds, places: ReadonlyMap<string, AskKbPlace>,
): { from?: string; to?: string } {
  const nameOf = (id?: string) => (id ? places.get(id)?.names[lang]?.trim() : undefined);
  const from = nameOf(ids.from_place_id);
  const to = nameOf(ids.to_place_id);
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

function validTime(value: string): boolean {
  return localTime.test(value) && Number.isFinite(Date.parse(value));
}

function nonnegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function calibrationKey(signals: AnswerSignals): string {
  return `${signals.intent}/${signals.entity}/${signals.evidence}`;
}

export function acceptEvidence(signals: AnswerSignals, calibration?: AnswerCalibration): boolean {
  const measured = calibration?.samples[calibrationKey(signals)];
  // Before training data arrives, use a conservative provisional prior for direct lookups only.
  // A kNN intent has already passed its model's calibrated similarity gate.
  const trusted = (signals.intent === 'lexicon' || signals.intent === 'knn') && (signals.evidence === 'calculation' ||
    ((signals.evidence === 'kb' || signals.evidence === 'derived') && ['exact', 'stem', 'context'].includes(signals.entity)));
  const bucket = measured ?? (trusted ? { correct: 4, total: 4 } : { correct: 0, total: 0 });
  if (!Number.isSafeInteger(bucket.correct) || !Number.isSafeInteger(bucket.total) ||
      bucket.correct < 0 || bucket.total < bucket.correct) return false;
  // Laplace-smoothed empirical P(correct), strict +1/0/−2 break-even.
  return 3 * (bucket.correct + 1) > 2 * (bucket.total + 2);
}

/** Only phrasings built from verified evidence can be rendered. */
export async function rephrase(
  llm: LlmRuntime, question: string, evidence: readonly Evidence[], signal?: AbortSignal,
): Promise<{ text: string; outcome: 'accepted' | 'unchanged' | 'rejected' | 'skipped' }> {
  const baseline = evidence.map(item => item.text).join(' ');
  // Keep every material fact, but allow a source-grounded short lead-in before its supporting detail.
  const reordered = evidence.flatMap(item => {
    if (item.calculation?.facts.intent !== 'sunset_eta') return [item.alternative ?? item.text];
    const boundary = item.text.indexOf('. ');
    return boundary === -1 ? [item.text] : [item.text.slice(boundary + 2), item.text.slice(0, boundary + 1)];
  }).join(' ');
  const reversed = evidence.map(item => item.text).reverse().join(' ');
  const choices = [...new Set([baseline, reordered, reversed])];
  if (choices.length === 1) return { text: baseline, outcome: 'skipped' };
  const ids = choices.map((_, index) => String(index));
  const output = await llm.complete({
    prompt: `Question: ${JSON.stringify(question)}\nVerified phrasings: ${JSON.stringify(choices)}`,
    systemPrompt: 'Choose the most direct verified phrasing for the question. Return its zero-based index as a JSON string.',
    grammar: choiceGrammar(ids), maxTokens: 8, signal,
  });
  const choice: unknown = JSON.parse(output);
  const index = typeof choice === 'string' ? ids.indexOf(choice) : -1;
  // Only the exact vetted strings are ever rendered, so every number, name and citation derives from evidence.
  if (index < 0) return { text: baseline, outcome: 'rejected' };
  return { text: choices[index]!, outcome: index === 0 ? 'unchanged' : 'accepted' };
}
