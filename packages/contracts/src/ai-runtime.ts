// Contract owner: AI (S6).
export type AiLanguage = 'kk' | 'ru' | 'en';
export type EmbeddingPurpose = 'query' | 'passage';

export interface Embedder {
  /** Identifies the model and vector format. Indexes must match this ID. */
  readonly modelId: string;
  readonly dimensions: number;
  load(signal?: AbortSignal): Promise<void>;
  /** Returns one L2-normalized vector per input, in the same order. */
  embed(texts: readonly string[], purpose: EmbeddingPurpose, signal?: AbortSignal): Promise<readonly Float32Array[]>;
  dispose(): Promise<void>;
}

/** Offline retrieval asset. Entries use `<kb citation>@<language>` as their IDs. */
export interface DenseIndex {
  readonly modelId: string;
  readonly dimensions: number;
  readonly entries: readonly {
    readonly id: string;
    readonly text: string;
    /**
     * Unit floats, or base64 of one unsigned byte per dimension in [0, 254].
     * Decode bytes as (byte - 127) and L2-normalize.
     */
    readonly vector: readonly number[] | string;
  }[];
  /** Optional kNN prototypes, in the same vector encoding. */
  readonly intents?: readonly {
    readonly intent: AiIntent;
    readonly question: string;
    readonly vector: readonly number[] | string;
  }[];
}

export interface LlmCompletionRequest {
  readonly prompt: string;
  readonly systemPrompt?: string;
  /** llama.cpp GBNF grammar. Every production completion is constrained. */
  readonly grammar: string;
  readonly maxTokens: number;
  readonly signal?: AbortSignal;
}

export interface LlmRuntime {
  readonly modelId: string;
  load(signal?: AbortSignal): Promise<void>;
  complete(request: LlmCompletionRequest): Promise<string>;
  /** Cancels the active completion, if one exists. */
  abort(): Promise<void>;
  dispose(): Promise<void>;
}

export type AiCalcIntent =
  | 'sunset_eta' | 'nearest_fuel' | 'nearest_medical' | 'nearest_water'
  | 'route_howto' | 'trip_risk';

export type AiKbIntent =
  | 'rules' | 'hours' | 'contacts' | 'safety' | 'description' | 'price'
  | 'access' | 'coverage' | 'permit' | 'heritage' | 'status'
  | 'water' | 'fuel' | 'medical' | 'accommodation' | 'food' | 'weather' | 'private_contacts' | 'rental' | 'elevation'
  /** Never answerable offline: they exist so a refusal names what is missing. No KB field has these names. */
  | 'credentials' | 'personal_data' | 'road_conditions';

export type AiIntent = AiCalcIntent | AiKbIntent;

export interface AiIntentResult {
  readonly intent: AiIntent;
  readonly method: 'lexicon' | 'knn' | 'llm' | 'retrieval';
}

export interface AiEntityMatch {
  readonly placeId: string;
  readonly method: 'exact' | 'stem' | 'fuzzy' | 'context';
  /** UTF-16 offsets of a mention, or null for context-only matches. */
  readonly span: readonly [start: number, end: number] | null;
}

export interface AiRetrievalHit {
  readonly citation: `kb:place:${string}#${string}`;
  readonly placeId: string;
  readonly field: string;
  readonly score: number;
  readonly lexicalRank?: number;
  readonly denseRank?: number;
}
