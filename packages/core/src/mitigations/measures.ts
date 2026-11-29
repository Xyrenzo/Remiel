import type { Factor, TripEvaluation } from '../risk/types.ts';
import type { MitigationDefinition, Parameter } from './catalogue.ts';

export interface VerifiedChange {
  parameter: Parameter;
  value: number | string;
  resolved: readonly Factor[];
}

export interface AppliedMitigation {
  definition: MitigationDefinition;
  location: string;
  parameter?: { name: Parameter; value: number | string };
}

export function buildMitigations(
  input: TripEvaluation,
  factors: readonly Factor[],
  catalogue: readonly MitigationDefinition[],
  verifiedChanges: readonly VerifiedChange[] = [],
): AppliedMitigation[] {
  const measures = new Map<string, AppliedMitigation>();
  for (const factor of factors) {
    const departure = factor.code === 'fuel_gap' && input.fuel.intervals.known &&
      input.fuel.intervals.value.some(interval => interval.start_reason === 'trip_start' &&
        interval.id === factor.segment && interval.end_day === factor.day);
    for (const definition of catalogue) {
      if (definition.factor !== factor.code ||
          (definition.condition === 'departure' && !departure) ||
          (definition.condition === 'after_refuel' && departure)) continue;
      const key = JSON.stringify([definition.code, factor.segment]);
      const previous = measures.get(key);
      const measure = previous ?? { definition, location: factor.segment };
      if (!measure.parameter) {
        const change = verifiedChanges.find(change => change.parameter === definition.parameter &&
          change.resolved.some(resolved => resolved.code === factor.code && resolved.segment === factor.segment &&
            resolved.day === factor.day));
        if (change) measure.parameter = { name: change.parameter, value: change.value };
      }
      if (!previous) measures.set(key, measure);
    }
  }
  return [...measures.values()];
}

/** Competition §5.1 shape. Quantified what-if values are available through the internal API. */
export function competitionMitigations(measures: readonly AppliedMitigation[]): Array<{ code: string }> {
  return measures.map(({ definition }) => ({ code: definition.code }));
}
