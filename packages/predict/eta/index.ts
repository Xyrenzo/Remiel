import type { PredictEtaResult } from '@remiel/contracts/predict';
import { PSP_DEFAULT_GRACE_S, PSP_MAX_GRACE_S, PSP_MIN_GRACE_S } from '@remiel/contracts/psp';
import { NANO_KM_PER_KM, type CsrGraph, type GraphId } from '@remiel/core/graph';

export const PLANNING_SPEED_KMH = Object.freeze({
  asphalt: 60, gravel: 40, dirt: 30, offroad: 15,
} as const);

type Surface = keyof typeof PLANNING_SPEED_KMH;

const CONSERVATIVE_SPEED_KMH: Readonly<Record<Surface, number>> = {
  asphalt: 40, gravel: 25, dirt: 18, offroad: 10,
};

export interface EtaLeg {
  length_m: number;
  surface: Surface | null;
  expected_kmh?: number;
  conservative_kmh?: number;
}

export interface ObservedEtaDuration {
  observation_id: string;
  route_key: string;
  source: string;
  status: 'observed';
  /** End-to-end elapsed duration, including the planned stops for this route profile. */
  duration_s: number;
}

export interface EtaOptions {
  grace_s?: number;
  planned_stop_s?: number;
  /** A stable identifier for the route, direction and planned stop profile. */
  route_key?: string;
  observations?: readonly ObservedEtaDuration[];
}

export function estimateRouteEta(graph: CsrGraph, route: readonly GraphId[], options?: EtaOptions): PredictEtaResult | null {
  const legs: EtaLeg[] = [];
  for (const id of route) {
    const index = graph.edgeIndex(id);
    if (index === undefined || !Number.isFinite(graph.lengthNkm[index])) return null;
    legs.push({ length_m: graph.lengthNkm[index]! / (NANO_KM_PER_KM / 1_000), surface: graph.edges[index]!.surface ?? null });
  }
  return estimateEta(legs, options);
}

/** Durations are rounded up in whole seconds. Speeds are explicit planning assumptions. */
export function estimateEta(legs: readonly EtaLeg[], options: EtaOptions = {}): PredictEtaResult | null {
  const grace = options.grace_s ?? PSP_DEFAULT_GRACE_S;
  const stops = options.planned_stop_s ?? 0;
  if (!legs.length || !Number.isSafeInteger(grace) || grace < PSP_MIN_GRACE_S || grace > PSP_MAX_GRACE_S ||
    !Number.isSafeInteger(stops) || stops < 0) return null;
  const observations = new Map<string, number>();
  const conflicts = new Set<string>();
  if (options.route_key?.trim()) {
    for (const sample of options.observations ?? []) {
      if (sample.status !== 'observed' || sample.route_key !== options.route_key || !sample.source.trim() ||
        !sample.observation_id.trim() || !Number.isSafeInteger(sample.duration_s) || sample.duration_s <= 0 ||
        conflicts.has(sample.observation_id)) continue;
      const previous = observations.get(sample.observation_id);
      if (previous !== undefined && previous !== sample.duration_s) {
        conflicts.add(sample.observation_id);
        observations.delete(sample.observation_id);
      } else {
        observations.set(sample.observation_id, sample.duration_s);
      }
    }
  }
  if (observations.size >= 20) {
    const durations = [...observations.values()].sort((a, b) => a - b);
    const expected = durations[Math.ceil(durations.length * 0.5) - 1]!;
    const conservative = durations[Math.ceil(durations.length * 0.9) - 1]!;
    if (!Number.isSafeInteger(conservative + grace)) return null;
    return {
      method: 'observed_quantiles', expected_s: expected, conservative_s: conservative,
      deadline_s: conservative + grace, grace_s: grace, observations: observations.size,
    };
  }
  let expectedUs = BigInt(stops) * 1_000_000n;
  let conservativeUs = expectedUs;
  for (const leg of legs) {
    const lengthMm = Math.round(leg.length_m * 1_000);
    if (!Number.isSafeInteger(lengthMm) || leg.length_m < 0) return null;
    if (!lengthMm) continue;
    const expectedSpeed = leg.expected_kmh ?? (leg.surface === null ? 0 : PLANNING_SPEED_KMH[leg.surface]);
    const conservativeSpeed = leg.conservative_kmh ?? (leg.surface === null ? 0 : CONSERVATIVE_SPEED_KMH[leg.surface]);
    const expectedMilliKmh = Math.round(expectedSpeed * 1_000);
    const conservativeMilliKmh = Math.round(conservativeSpeed * 1_000);
    if (!Number.isSafeInteger(expectedMilliKmh) || !Number.isSafeInteger(conservativeMilliKmh) ||
      conservativeMilliKmh <= 0 || conservativeSpeed > expectedSpeed) return null;
    const numerator = BigInt(lengthMm) * 3_600_000n;
    const expectedDenominator = BigInt(expectedMilliKmh);
    const conservativeDenominator = BigInt(conservativeMilliKmh);
    expectedUs += (numerator + expectedDenominator - 1n) / expectedDenominator;
    conservativeUs += (numerator + conservativeDenominator - 1n) / conservativeDenominator;
  }
  const expected = Number((expectedUs + 999_999n) / 1_000_000n);
  const conservative = Number((conservativeUs + 999_999n) / 1_000_000n);
  if (expected <= 0 || !Number.isSafeInteger(conservative + grace)) return null;
  return {
    method: 'deterministic', expected_s: expected, conservative_s: conservative,
    deadline_s: conservative + grace, grace_s: grace,
  };
}
