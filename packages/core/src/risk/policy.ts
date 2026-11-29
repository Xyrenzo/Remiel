import type { MissingPolicy } from './types.ts';

/**
 * ADR-005 switch. The runtime is pure, so the caller reads `config/competition.json` and passes the decoded
 * object. An absent key means the literal competition rule; any other value is rejected, never guessed.
 */
export function missingPolicyFromConfig(config: unknown): MissingPolicy {
  const value = config && typeof config === 'object'
    ? (config as { missingPolicy?: unknown }).missingPolicy
    : undefined;
  if (value === undefined || value === 'literal') return 'literal';
  if (value === 'kleene') return 'kleene';
  throw new Error(`config/competition.json: unknown missingPolicy ${JSON.stringify(value)}`);
}
