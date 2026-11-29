import { NEUTRAL_FACTORS, RED_FACTORS, RED_PAIR } from '@remiel/contracts';
import type { FactorCode, RiskBand } from './types.ts';

export function levelFor(factors: ReadonlySet<FactorCode>): RiskBand {
  if (RED_FACTORS.some(code => factors.has(code)) || RED_PAIR.every(code => factors.has(code))) return 'red';
  for (const code of factors) {
    if (!NEUTRAL_FACTORS.includes(code)) return 'yellow';
  }
  return 'green';
}
