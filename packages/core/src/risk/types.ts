import type { FactorCode, FactorOut, RiskLevel } from '@remiel/contracts';
import type { TripEvaluation } from '../model/index.ts';

export { FACTOR_CODES, type FactorCode, type RiskLevel } from '@remiel/contracts';
export type { TripEvaluation } from '../model/index.ts';

export type RiskBand = Exclude<RiskLevel, 'insufficient_data'>;
export type MissingPolicy = 'literal' | 'kleene';
export type Truth = 'TRUE' | 'FALSE' | 'UNKNOWN';
export type Factor = FactorOut;
export type Evidence = FactorOut['evidence'];

export interface RiskOptions {
  missingPolicy?: MissingPolicy;
  /** Return true only when visitor rules exist for this exact place in the offline KB. */
  hasSacredRules?: (placeId: string) => boolean;
}

export interface FactorResult {
  truth: Truth;
  factors: Factor[];
  /** False if any event, including an event with a different location, is unconfirmed. */
  complete: boolean;
}

export interface FactorRule {
  code: FactorCode;
  evaluate(input: TripEvaluation, options?: RiskOptions): FactorResult;
}
