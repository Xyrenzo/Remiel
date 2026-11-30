// Headless, fs-free API of the competition pipeline (same code path as the CLI). Owner: CORE (S1).
// Used by the mobile app (byte parity with `safetrip`, architecture §7) and by tests/parity
// (REMIEL_MOBILE_BUNDLE may point to a bundle that re-exports these functions).
import type { CompetitionConfig, FeatureFlags } from '@remiel/contracts';
import { ANSWER_KEY_ORDER, DEFAULT_FEATURES } from '@remiel/contracts';
import { mitigations, parse } from '@remiel/core';
import { answerAll } from './ask.ts';
import { assessTrips } from './assess.ts';
import { ordered, parseJsonl, toJsonl } from './jsonl.ts';
import { sacredRulesFrom } from './kbrules.ts';

export interface HeadlessOptions {
  /** Text of data/mitigations.csv (bundle it); without it no mitigations are emitted. */
  mitigationsCsv?: string;
  competition?: CompetitionConfig;
  /** data/kb/places.jsonl text (ask only). */
  placesJsonl?: string;
  features?: FeatureFlags;
}

function graphOf(roadsGeojson: string): parse.RoadGraph {
  let t = roadsGeojson;
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  return parse.parseGraph(JSON.parse(t));
}

export interface AssessText { out: string; calc: string }

/** trips.jsonl text + roads.geojson text → exact assess.jsonl text (and the calc sidecar text). */
export function assessJsonlWithCalc(tripsJsonl: string, roadsGeojson: string, opts: HeadlessOptions = {}): AssessText {
  const res = assessTrips(parseJsonl(tripsJsonl), graphOf(roadsGeojson), {
    competition: opts.competition ?? { missingPolicy: 'literal' },
    catalogue: opts.mitigationsCsv ? mitigations.parseMitigationsCsv(opts.mitigationsCsv) : [],
    hasSacredRules: sacredRulesFrom(opts.placesJsonl ? parseJsonl(opts.placesJsonl).filter((l) => l.ok).map((l) => l.value) : []),
  });
  return { out: toJsonl(res.records), calc: toJsonl(res.calc) };
}

export function assessJsonl(tripsJsonl: string, roadsGeojson: string, opts: HeadlessOptions = {}): string {
  return assessJsonlWithCalc(tripsJsonl, roadsGeojson, opts).out;
}

export async function askJsonlWithCalc(questionsJsonl: string, roadsGeojson: string | null, tripsJsonl: string, opts: HeadlessOptions = {}): Promise<AssessText> {
  const res = await answerAll({
    questions: parseJsonl(questionsJsonl), trips: parseJsonl(tripsJsonl ?? ''), graph: roadsGeojson ? graphOf(roadsGeojson) : null,
    places: opts.placesJsonl ? parseJsonl(opts.placesJsonl).filter((l) => l.ok).map((l) => l.value) : [],
    competition: opts.competition ?? { missingPolicy: 'literal' },
    catalogue: opts.mitigationsCsv ? mitigations.parseMitigationsCsv(opts.mitigationsCsv) : [],
    features: opts.features ?? { ...DEFAULT_FEATURES }, root: '',
  });
  return { out: toJsonl(res.answers.map((a) => ordered(a, ANSWER_KEY_ORDER))), calc: toJsonl(res.calc) };
}

export async function askJsonl(questionsJsonl: string, roadsGeojson: string | null, tripsJsonl: string, opts: HeadlessOptions = {}): Promise<string> {
  return (await askJsonlWithCalc(questionsJsonl, roadsGeojson, tripsJsonl, opts)).out;
}

export { assessTrips } from './assess.ts';
export { answerAll } from './ask.ts';
export { parseJsonl, toJsonl, ordered } from './jsonl.ts';
