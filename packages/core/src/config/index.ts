// @remiel/core/config — owner: CORE (S1). Pure parsing of config/features.json (+ REMIEL_FEATURES env override)
// and config/competition.json. File reading is done by the caller (CLI / app) so core stays I/O-free.
import type { CompetitionConfig, CoreWarning, FeatureFlags } from '@remiel/contracts';
import { DEFAULT_FEATURES } from '@remiel/contracts';

export interface Loaded<T> { value: T; warnings: CoreWarning[] }

function coerce(def: unknown, raw: unknown): unknown | undefined {
  if (typeof def === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    if (raw === 'true' || raw === '1' || raw === 1) return true;
    if (raw === 'false' || raw === '0' || raw === 0) return false;
    return undefined;
  }
  return typeof raw === 'string' ? raw : undefined;
}

/** Merge defaults ← features.json object ← REMIEL_FEATURES ("k=v,k=v"). Unknown keys/values → warnings. */
export function resolveFeatures(fileJson: unknown, env?: string): Loaded<FeatureFlags> {
  const warnings: CoreWarning[] = [];
  const out: Record<string, unknown> = { ...DEFAULT_FEATURES };
  const apply = (k: string, v: unknown, src: string) => {
    if (!Object.hasOwn(DEFAULT_FEATURES, k)) { warnings.push({ code: 'feature_unknown', path: src, message: `unknown feature flag ${k}` }); return; }
    const c = coerce((DEFAULT_FEATURES as Record<string, unknown>)[k], v);
    if (c === undefined) { warnings.push({ code: 'feature_invalid', path: src, message: `invalid value for ${k}: ${JSON.stringify(v)}` }); return; }
    if (k === 'routing.backend' && c !== 'dijkstra' && c !== 'bmssp') { warnings.push({ code: 'feature_invalid', path: src, message: `routing.backend must be dijkstra|bmssp` }); return; }
    out[k] = c;
  };
  if (fileJson && typeof fileJson === 'object' && !Array.isArray(fileJson)) {
    for (const k of Object.keys(fileJson).sort()) apply(k, (fileJson as Record<string, unknown>)[k], 'config/features.json');
  } else if (fileJson !== undefined && fileJson !== null) warnings.push({ code: 'feature_file_invalid', path: 'config/features.json', message: 'not an object' });
  if (env) for (const part of env.split(',')) {
    const t = part.trim();
    if (!t) continue;
    const i = t.indexOf('=');
    if (i < 0) { apply(t, true, 'REMIEL_FEATURES'); continue; }
    apply(t.slice(0, i).trim(), t.slice(i + 1).trim(), 'REMIEL_FEATURES');
  }
  return { value: out as unknown as FeatureFlags, warnings };
}

/** config/competition.json; default missingPolicy = literal (ADR-005). */
export function resolveCompetition(fileJson: unknown): Loaded<CompetitionConfig> {
  const warnings: CoreWarning[] = [];
  let missingPolicy: CompetitionConfig['missingPolicy'] = 'literal';
  if (fileJson && typeof fileJson === 'object') {
    const m = (fileJson as Record<string, unknown>)['missingPolicy'];
    if (m === 'literal' || m === 'kleene') missingPolicy = m;
    else if (m !== undefined) warnings.push({ code: 'config_invalid', path: 'config/competition.json', message: `missingPolicy ${JSON.stringify(m)} invalid; literal used` });
  }
  return { value: { missingPolicy }, warnings };
}
