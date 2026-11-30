// Offline assistant: the headless `safetrip ask` pipeline (retrieval, calculator and templates are the
// CLI's own code). This module only opens the record behind each citation.
import { answerAll, ordered, parseJsonl, toJsonl } from "@remiel/cli";
import type { AskKbPlace, DenseIndex } from "@remiel/ai";
import { ANSWER_KEY_ORDER, DEFAULT_FEATURES } from "@remiel/contracts";
import type { CalcRecord } from "@remiel/contracts";
import type { Embedder } from "@remiel/contracts/ai-runtime";
import type { Region } from "./engine.ts";
import type { Language } from "../i18n/index.ts";
import { asText, readNodes } from "./trip.ts";
import type { TripInput } from "./trip.ts";
import type { OnlineEvidence } from "./online.ts";

export interface Question {
  qid: string;
  lang?: Language;
  question: string;
  context: { trip_id: string; node: string; target: string; now: string | null };
}

export interface Citation {
  uri: string;
  value: unknown;
  source?: unknown;
  status?: string;
}

export interface Answer {
  language: Language;
  text: string;
  citations: Citation[];
  abstained: boolean;
  missing: string[];
  /** The exact line `safetrip ask` writes for this question. */
  recordJsonl: string;
  /** The raw offline answer and its calculations, for the optional online rephrasing. */
  evidence: OnlineEvidence;
}

export function initialContext(trip: TripInput): Question["context"] {
  const days = trip.days;
  const first = readNodes(days[0]?.nodes);
  const last = readNodes(days.at(-1)?.nodes);
  return { trip_id: trip.trip_id, node: first[0] ?? "", target: last.at(-1) ?? "", now: asText(days[0]?.start_at) || null };
}

export function citationKind(uri: string): "kb" | "calc" | null {
  if (/^kb:place:[^#]+#[^#]+$/.test(uri)) return "kb";
  if (/^calc:[^#]+#[^#]+$/.test(uri)) return "calc";
  return null;
}

function describe(uri: string, places: readonly AskKbPlace[], records: ReadonlyMap<string, CalcRecord>): Citation {
  const calculation = records.get(uri);
  if (calculation) return { uri, value: calculation.values, source: calculation.method, status: "calculated" };
  const match = /^kb:place:([^#]+)#(.+)$/.exec(uri);
  const place = match && places.find(entry => entry.id === match[1]);
  const field = place ? place.fields[match![2]!] : undefined;
  if (!place || !field) return { uri, value: null };
  return {
    uri,
    value: { place: place.names, text: field.text, basis: field.basis, ...(field.method && { method: field.method }) },
    source: place.sources.filter(source => field.source_ids.includes(source.id)),
    status: Object.entries(field.i18n).map(([lang, state]) => `${lang}: ${state?.status}`).join(", "),
  };
}

/** Optional on-device retrieval. Without it the pipeline is the CLI's lexical one. */
export interface DenseOption {
  embedder: Embedder;
  denseIndex?: DenseIndex;
}

export async function askOffline(
  question: Question, trip: TripInput, region: Region, dense?: DenseOption,
): Promise<Answer> {
  const request = { qid: question.qid, lang: question.lang, question: question.question, context: question.context };
  const result = await answerAll({
    questions: parseJsonl(JSON.stringify(request)), trips: parseJsonl(JSON.stringify(trip)),
    graph: region.graph, places: region.places, competition: region.competition, catalogue: region.catalogue,
    features: { ...DEFAULT_FEATURES }, root: "", ...dense,
  });
  const answer = result.answers[0]!;
  const calculations = new Map((result.calc as unknown as CalcRecord[]).map(row => [row.ref as string, row]));
  return {
    language: answer.lang,
    text: answer.answer,
    abstained: answer.abstained,
    missing: [...answer.missing],
    citations: answer.citations.map(uri => describe(uri, region.places, calculations)),
    recordJsonl: toJsonl([ordered(answer, ANSWER_KEY_ORDER)]),
    evidence: { offline: answer, calculations: result.calc as unknown as OnlineEvidence["calculations"] },
  };
}
