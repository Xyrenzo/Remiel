import { calcCitation } from '@remiel/contracts';
import type { AssessRecord, CalcCitation, MitigationOut, SegmentOut } from '@remiel/contracts';
import { summarize } from '../i18n/index.ts';
import { buildMitigations, competitionMitigations } from '../mitigations/index.ts';
import type { AppliedMitigation, MitigationDefinition } from '../mitigations/index.ts';
import { kmRounded1, minutesRounded } from '../num/index.ts';
import { assess } from './assess.ts';
import type { RiskOptions, TripEvaluation } from './types.ts';

export interface AssessRecordOptions extends RiskOptions {
  /** Parsed data/mitigations.csv (`mitigations.parseMitigationsCsv`). */
  catalogue: readonly MitigationDefinition[];
  /** Defaults to `calc:<trip_id>#route` when the whole route is known; null when no sidecar is written. */
  calcRef?: CalcCitation | null;
}

/** Legs with an unknown distance or drive time are omitted: no number is invented for them. */
export function segmentsOf(input: TripEvaluation): SegmentOut[] {
  return input.days.flatMap(day => day.legs.flatMap((leg): SegmentOut[] => {
    if (!leg.distance_nkm.known || !leg.drive_ns.known) return [];
    const segment: SegmentOut = {
      id: leg.id,
      distance_km: kmRounded1(leg.distance_nkm.value),
      drive_min: minutesRounded(leg.drive_ns.value),
      day: leg.day,
      from: leg.from,
      to: leg.to,
    };
    if (leg.edges.known) segment.edges = leg.edges.value.map(edge => edge.edge_id);
    if (leg.arrive.known) segment.arrive_at = leg.arrive.value.iso;
    return [segment];
  }));
}

/** §5.1 shape `{code}`; the location is added only when one code applies at several places. */
function mitigationsOut(measures: readonly AppliedMitigation[]): MitigationOut[] {
  return competitionMitigations(measures).map((measure, index, all) =>
    all.filter(other => other.code === measure.code).length > 1
      ? { ...measure, segment: measures[index]!.location }
      : measure);
}

/** `safetrip assess` record for one evaluated trip. Key order follows ASSESS_KEY_ORDER. */
export function assessRecord(input: TripEvaluation, options: AssessRecordOptions): AssessRecord {
  const assessment = assess(input, options);
  const measures = buildMitigations(input, assessment.factors, options.catalogue);
  const { summary_ru, summary_kk, summary_en } = summarize(input, assessment, measures, true);
  return {
    trip_id: input.trip_id,
    risk: assessment.level,
    segments: segmentsOf(input),
    factors: assessment.factors,
    mitigations: mitigationsOut(measures),
    summary_ru,
    summary_kk,
    summary_en,
    missing_fields: assessment.level === 'insufficient_data' ? assessment.missing_fields : [],
    warnings: [...input.warnings],
    calc_ref: options.calcRef !== undefined ? options.calcRef
      : input.edges.known ? calcCitation(input.trip_id, 'route') : null,
  };
}

export type CompetitionRisk = Pick<AssessRecord,
  'risk' | 'factors' | 'mitigations' | 'summary_ru' | 'summary_kk' | 'summary_en' | 'missing_fields'>;

/** S4's fields only, for a caller that assembles segments, warnings and the calc reference itself. */
export function assessCompetitionRisk(
  input: TripEvaluation,
  catalogue: readonly MitigationDefinition[],
  options: RiskOptions = {},
): CompetitionRisk {
  const { risk, factors, mitigations, summary_ru, summary_kk, summary_en, missing_fields } =
    assessRecord(input, { ...options, catalogue });
  return { risk, factors, mitigations, summary_ru, summary_kk, summary_en, missing_fields };
}
