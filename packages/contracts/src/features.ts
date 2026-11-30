// Contract area: features. Owner: Orchestrator (S0). Status: v1.
// Flags never change `safetrip assess` / `safetrip ask` output except `ai.dense`/`ai.llm`
// inside the documented ask pipeline (isolation test, ADR-011).
// Source: config/features.json, overridden by env REMIEL_FEATURES="key=value,key=value"
// (value: true|false|1|0|<string>). Loader lives in @remiel/core (config).

export type RoutingBackend = 'dijkstra' | 'bmssp';

export interface FeatureFlags {
  'routing.backend': RoutingBackend; // bmssp = experimental, must give identical routes or fall back
  'ai.dense': boolean;               // dense retrieval in ask (hybrid RRF)
  'ai.llm': boolean;                 // constrained LLM intent + paraphrase behind validator
  'ai.online': boolean;              // app only: optional online LLM rephrasing of cited evidence (user's own key); never used by the CLI
  'psp': boolean;
  'vehicle.obd': boolean;
  'predict.eta': boolean;
  'predict.network': boolean;
  'predict.location': boolean;
}

export const DEFAULT_FEATURES: Readonly<FeatureFlags> = Object.freeze({
  'routing.backend': 'dijkstra',
  'ai.dense': true,
  'ai.llm': false,
  'ai.online': false,
  'psp': true,
  'vehicle.obd': true,
  'predict.eta': true,
  'predict.network': true,
  'predict.location': true,
});

/** Competition semantics config (config/competition.json). ADR-005. */
export interface CompetitionConfig {
  missingPolicy: 'literal' | 'kleene';
}
