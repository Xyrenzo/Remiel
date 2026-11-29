import { FACTOR_RULES } from './factors.ts';
import { levelFor } from './level.ts';
import { findMissingFields } from './mandatory.ts';
import type { Factor, FactorCode, RiskBand, RiskLevel, RiskOptions, TripEvaluation, Truth } from './types.ts';
import { unknownPaths } from './unknowns.ts';

export interface RiskAssessment {
  level: RiskLevel;
  /** Internal range over FALSE/TRUE completions of UNKNOWN rules. */
  level_bounds: { min: RiskBand; max: RiskBand };
  factors: Factor[];
  truth: Record<FactorCode, Truth>;
  uncertainFactors: FactorCode[];
  missing_fields: string[];
}

const order = { green: 0, yellow: 1, red: 2 } as const;

export function assess(input: TripEvaluation, options: RiskOptions = {}): RiskAssessment {
  const proven = new Set<FactorCode>();
  const possible = new Set<FactorCode>();
  const seen = new Set<string>();
  const factors: Factor[] = [];
  const uncertainFactors: FactorCode[] = [];
  const truth = {} as Record<FactorCode, Truth>;

  for (const rule of FACTOR_RULES) {
    const result = rule.evaluate(input, options);
    truth[rule.code] = result.truth;
    if (!result.complete) uncertainFactors.push(rule.code);
    if (result.truth === 'TRUE') proven.add(rule.code);
    if (result.truth !== 'FALSE') possible.add(rule.code);
    for (const factor of result.factors) {
      const key = JSON.stringify([factor.code, factor.segment, factor.day]);
      if (seen.has(key)) continue;
      seen.add(key);
      factors.push(factor);
    }
  }
  const missing_fields = findMissingFields(input);
  const min = levelFor(proven);
  const max = levelFor(possible);
  let level: RiskLevel = 'insufficient_data';
  if (options.missingPolicy === 'kleene') {
    if (min === max) level = min;
  } else if (missing_fields.length === 0 && min === max) {
    level = min;
  }
  if (level === 'insufficient_data' && missing_fields.length === 0) missing_fields.push(...unknownPaths(input));
  return { level, level_bounds: { min, max }, factors, truth, uncertainFactors, missing_fields };
}

export function lowersLevel(before: RiskLevel, after: RiskLevel): boolean {
  return before !== 'insufficient_data' && after !== 'insufficient_data' && order[after] < order[before];
}
