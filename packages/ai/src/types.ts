import type {
  AiCalcIntent, AiEntityMatch, AiIntentResult, AiLanguage, AiRetrievalHit, DenseIndex, Embedder, LlmRuntime,
} from '@remiel/contracts/ai-runtime';
export type { DenseIndex } from '@remiel/contracts/ai-runtime';

export interface AskLocation {
  readonly trip_id?: string | null;
  readonly node?: string | null;
  readonly target?: string | null;
  readonly now?: string | null;
  readonly fuel_fraction?: string | number | null;
  readonly range_km?: string | number | null;
}

export interface AskQuestion {
  readonly qid: string;
  readonly lang?: AiLanguage | null;
  readonly question: string;
  readonly context?: AskLocation | null;
}

export interface AskAnswer {
  qid: string;
  answer: string;
  citations: AskCitation[];
  abstained: boolean;
  lang: AiLanguage;
  missing: string[];
  warnings: { code: string; path?: string; message: string }[];
}

export type AskCitation = `kb:place:${string}#${string}` | `calc:${string}#${string}`;

export type KbTextStatus = 'machine_translated' | 'needs_review' | 'reviewed_user' | 'disputed';
export interface AskKbField {
  readonly text: Partial<Record<AiLanguage, string>>;
  readonly i18n: Partial<Record<AiLanguage, { readonly status: KbTextStatus }>>;
  readonly basis: 'stated' | 'inferred';
  readonly source_ids: readonly string[];
  readonly method?: string;
  /** `general`: guidance published for every place of this kind, not rules issued for this site. */
  readonly scope?: 'site' | 'general';
}

/** Read-only projection of the DATA-KB place contract. */
export interface AskKbPlace {
  readonly id: string;
  readonly type: string;
  readonly names: Partial<Record<AiLanguage, string>>;
  readonly aliases: readonly string[];
  readonly fields: Readonly<Record<string, AskKbField | undefined>>;
  readonly sources: readonly { readonly id: string; readonly kind: string; readonly url: string }[];
  readonly graph?: { readonly node_id: string | null; readonly graph_sha256?: string | null };
}

/** The places a route joins, as far as the KB has them. */
export interface RouteEndIds { from_place_id?: string; to_place_id?: string }

export type CalcPart =
  | (RouteEndIds & { intent: 'sunset_eta'; arrival_at: string; sunset_at: string; margin_min: number })
  | {
    intent: 'nearest_fuel' | 'nearest_medical' | 'nearest_water'; place_id: string; distance_km: number;
    /** A station given only in the trip input (no KB record): its node and, if given, its name. */
    station_node?: string; station_name?: string;
  }
  | (RouteEndIds & { intent: 'route_howto'; distance_km: number; drive_min: number; arrival_at?: string })
  | { intent: 'trip_risk'; risk: 'green' | 'yellow' | 'red' };

export interface AskCalculationResult {
  readonly citation: `calc:${string}#${string}`;
  readonly facts: CalcPart;
  /** Original CORE record, using its own sidecar schema. */
  readonly record: { readonly ref: `calc:${string}#${string}`; readonly values: Readonly<Record<string, unknown>> };
}

export interface AskCalculationContext {
  readonly intent: AiCalcIntent;
  readonly question: AskQuestion;
  readonly targetPlace?: AskKbPlace;
  /** A start named in the question; otherwise the route starts at `question.context.node`. */
  readonly originPlace?: AskKbPlace;
}

export type AskCalculator = (
  request: AskCalculationContext,
) => AskCalculationResult | null | Promise<AskCalculationResult | null>;

export interface AnswerSignals {
  readonly entity: AiEntityMatch['method'] | 'none' | 'ambiguous';
  readonly intent: AiIntentResult['method'];
  readonly evidence: 'kb' | 'inferred' | 'derived' | 'calculation';
}

export interface AnswerCalibration {
  readonly samples: Readonly<Record<string, { readonly correct: number; readonly total: number }>>;
}

export interface AskTrace {
  qid: string;
  lang: AiLanguage;
  templateStatus: KbTextStatus;
  entities: readonly AiEntityMatch[];
  intents: readonly AiIntentResult[];
  ranked: readonly AiRetrievalHit[];
  candidates: { citation: string; signals: AnswerSignals; accepted: boolean }[];
  llmIntentOutcome?: 'classified' | 'unknown' | 'unavailable';
  llmOutcome?: 'accepted' | 'unchanged' | 'rejected' | 'skipped' | 'unavailable';
}

export interface AskContext {
  readonly places?: readonly AskKbPlace[];
  readonly calculate?: AskCalculator;
  readonly onCalculation?: (result: AskCalculationResult) => void;
  readonly embedder?: Embedder;
  readonly denseIndex?: DenseIndex;
  readonly calibration?: AnswerCalibration;
  readonly intentExamples?: readonly { intent: AiIntentResult['intent']; question: string }[];
  /** Research override of the per-model kNN acceptance gate. */
  readonly intentGate?: { readonly minScore: number; readonly minMargin: number };
  readonly llm?: LlmRuntime;
  readonly features?: Readonly<{ 'ai.dense'?: boolean; 'ai.llm'?: boolean }>;
  /** Select competition for the deterministic CLI and experiment for LLM research. */
  readonly mode?: 'competition' | 'experiment';
  readonly signal?: AbortSignal;
  readonly onTrace?: (trace: AskTrace) => void;
  readonly onRuntimeError?: (component: 'dense' | 'llm', error: unknown) => void;
}
