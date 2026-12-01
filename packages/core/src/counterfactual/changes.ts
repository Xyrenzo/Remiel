import type { TripInput } from '@remiel/contracts';
import type { RouterPort } from '../model/router.ts';
import { nano, nanoToDecimalString, nanoToNumber, NS_PER_MIN, SCALE_N } from '../num/index.ts';
import { formatIso, parseIso } from '../time/index.ts';
import { assess, lowersLevel } from '../risk/assess.ts';
import type { RiskAssessment } from '../risk/assess.ts';
import { checkedArrivals } from '../risk/observations.ts';
import type { Factor, RiskOptions, TripEvaluation } from '../risk/types.ts';
import type { Parameter, VerifiedChange } from '../mitigations/index.ts';

export interface RouteAlternative {
  /** Stable ID of the alternative (`safest`, `alternative-2`, …). */
  id: string;
  mode: 'Safest' | 'Alternative';
  /** GRAPH routing behind CORE's port; the evaluator rebuilds the whole trip with it. */
  router?: RouterPort;
}

export interface TripChange {
  /** Shift each planned start earlier by this many whole minutes, within its local daylight window. */
  departEarlierMinutes?: number;
  waterLiters?: number;
  fuelFraction?: number;
  vehicles?: number;
  route?: RouteAlternative;
}

interface Candidate {
  change: TripChange;
  parameter: Parameter;
  value: string | number;
}

export interface Counterfactual {
  change: TripChange;
  assessment: RiskAssessment;
  resolved: Factor[];
  /** Factors of the changed trip that the baseline did not have. */
  introduced: Factor[];
}

export interface CounterfactualResult {
  options: Counterfactual[];
  /** Independently verified per-factor changes, including changes that leave the trip level unchanged. */
  verifiedChanges: VerifiedChange[];
}

export interface CounterfactualRequest {
  baseline: TripEvaluation;
  /** Rebuilds the entire trip model, including route, weather, arrivals, fuel and coverage. */
  evaluateTrip(change: Readonly<TripChange>): TripEvaluation | null;
  /** Safest followed by alternatives (`routeAlternatives`). */
  routes?: readonly RouteAlternative[];
  /** Same policy as the baseline assessment. */
  riskOptions?: RiskOptions;
}

/**
 * The input of a changed trip, for `evaluateTrip` implementations: rebuild it with the CORE builder and
 * `change.route?.router`. The original input is not modified. Night windows are absolute times and stay.
 */
export function applyChange(input: TripInput, change: Readonly<TripChange>): TripInput {
  const trip = structuredClone(input);
  const shiftMs = (change.departEarlierMinutes ?? 0) * 60_000;
  if (shiftMs) {
    for (const day of trip.days) {
      const start = parseIso(day.start_at);
      if (start) day.start_at = formatIso(start.epoch_ms - shiftMs, start.sub_ns);
    }
  }
  if (change.waterLiters !== undefined) trip.water_l = String(change.waterLiters);
  if (change.fuelFraction !== undefined && trip.vehicle) trip.vehicle.fuel_fraction = String(change.fuelFraction);
  if (change.vehicles !== undefined) trip.vehicles = change.vehicles;
  return trip;
}

function ceilDivide(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

/** Bounds at the departure node, for the originally scheduled local date. */
function daylightStarts(input: TripEvaluation) {
  return input.days.map(day => {
    const point = day.arrivals.find(arrival => arrival.is_day_start);
    if (!day.start.known || !point?.night_windows.known) return null;
    // A regional stand-in sunrise (node without coordinates) is not confirmed daylight to advise a departure by.
    if (point.night_windows.value.some(window => window.source === 'noaa_regional')) return null;
    const start = day.start.value;
    const date = start.iso.slice(0, 10);
    let dawn = -Infinity;
    let dusk = Infinity;
    for (const { sunset, next_sunrise } of point.night_windows.value) {
      if (sunset.t >= next_sunrise.t) continue;
      if (next_sunrise.iso.startsWith(date)) dawn = Math.max(dawn, next_sunrise.t);
      if (sunset.iso.startsWith(date)) dusk = Math.min(dusk, sunset.t);
    }
    return Number.isFinite(dawn) && Number.isFinite(dusk) && dawn <= dusk
      ? { earliest: start.t - dusk, latest: start.t - dawn }
      : null;
  });
}

/** First whole-minute shift that clears a late arrival and keeps every departure in daylight. */
function departureCandidates(input: TripEvaluation): Candidate[] {
  const windows = daylightStarts(input);
  if (windows.length === 0 || windows.some(window => window === null)) return [];
  const earliest = Math.max(1, ...windows.map(window => Math.ceil(window!.earliest / NS_PER_MIN)));
  const latest = Math.min(...windows.map(window => Math.floor(window!.latest / NS_PER_MIN)));
  const minutes = new Set<number>();
  for (const point of checkedArrivals(input)) {
    if (!point.arrive.known || !point.night_windows.known) continue;
    const at = point.arrive.value.t;
    for (const { sunset, next_sunrise } of point.night_windows.value) {
      if (at <= sunset.t || at >= next_sunrise.t) continue;
      const shift = Math.max(earliest, Number(ceilDivide(BigInt(at) - BigInt(sunset.t), BigInt(NS_PER_MIN))));
      if (shift <= latest) minutes.add(shift);
    }
  }
  return [...minutes].sort((a, b) => a - b).map(value => ({
    change: { departEarlierMinutes: value }, parameter: 'minutes', value,
  }));
}

/** Smallest starting fraction (1e-9 steps) with first interval ≤ 80 % of the starting range. */
function fuelCandidates(input: TripEvaluation): Candidate[] {
  const { full_range_nkm: full, fuel_fraction: current, intervals } = input.fuel;
  if (!full.known || full.value <= 0 || !current.known || !intervals.known) return [];
  const fractions = new Set<number>();
  for (const interval of intervals.value) {
    if (interval.start_reason !== 'trip_start' || !interval.length_nkm.known) continue;
    const needed = ceilDivide(5n * BigInt(interval.length_nkm.value) * SCALE_N, 4n * BigInt(full.value));
    if (needed > BigInt(current.value) && needed <= SCALE_N) fractions.add(Number(needed));
  }
  return [...fractions].sort((a, b) => a - b).map(value => {
    const fuelFraction = nanoToNumber(value);
    return { change: { fuelFraction }, parameter: 'fuel_fraction', value: fuelFraction };
  });
}

/** Water that reaches 5 l per person per day. The reported value is the additional litres. */
function waterCandidates(input: TripEvaluation): Candidate[] {
  const { water_l: current, people, days } = input.water;
  if (!current.known || !people.known || people.value <= 0 || days <= 0) return [];
  const total = 5 * people.value * days;
  const totalNano = nano(total);
  if (totalNano === null || totalNano <= current.value) return [];
  return [{
    change: { waterLiters: total },
    parameter: 'liters',
    value: Number(nanoToDecimalString(totalNano - current.value)),
  }];
}

function sameLocation(a: Factor, b: Factor): boolean {
  return a.code === b.code && a.segment === b.segment && a.day === b.day;
}

function difference(from: RiskAssessment, other: RiskAssessment): Factor[] {
  return from.factors.filter(factor => !other.factors.some(candidate => sameLocation(factor, candidate)));
}

function* combinations(length: number, size: number, start = 0): Generator<number[]> {
  if (size === 0) {
    yield [];
    return;
  }
  for (let index = start; index <= length - size; index += 1) {
    for (const tail of combinations(length, size - 1, index + 1)) yield [index, ...tail];
  }
}

function* selections(groups: readonly Candidate[][], indices: readonly number[], offset = 0): Generator<Candidate[]> {
  if (offset === indices.length) {
    yield [];
    return;
  }
  for (const choice of groups[indices[offset]!]!) {
    for (const tail of selections(groups, indices, offset + 1)) yield [choice, ...tail];
  }
}

/**
 * Tests exact threshold changes and supplied alternative routes; every result passes through the full
 * `assess` again. Each option is the first verified improvement for a minimal set of changed inputs.
 */
export function counterfactuals(request: CounterfactualRequest): CounterfactualResult {
  const baseline = assess(request.baseline, request.riskOptions);
  const options: Counterfactual[] = [];
  const verifiedChanges: VerifiedChange[] = [];
  if (baseline.level === 'green' || baseline.level === 'insufficient_data') return { options, verifiedChanges };

  const groups: Candidate[][] = [
    baseline.truth.after_sunset === 'TRUE' ? departureCandidates(request.baseline) : [],
    baseline.truth.heat_water === 'TRUE' ? waterCandidates(request.baseline) : [],
    baseline.truth.fuel_gap === 'TRUE' ? fuelCandidates(request.baseline) : [],
    baseline.truth.single_vehicle_offroad === 'TRUE'
      ? [{ change: { vehicles: 2 }, parameter: 'vehicles' as const, value: 2 }]
      : [],
    [...new Map(request.routes?.map(route => [route.id, route])).values()].map(route => ({
      change: { route }, parameter: 'route_id' as const, value: route.id,
    })),
  ].filter(group => group.length > 0);

  const successfulSets: number[][] = [];
  for (let size = 1; size <= groups.length; size += 1) {
    for (const indices of combinations(groups.length, size)) {
      if (successfulSets.some(success => success.every(index => indices.includes(index)))) continue;
      let improved = false;
      for (const candidates of selections(groups, indices)) {
        const change: TripChange = Object.assign({}, ...candidates.map(candidate => candidate.change));
        const evaluation = request.evaluateTrip(change);
        if (!evaluation) continue;

        const assessment = assess(evaluation, request.riskOptions);
        if (assessment.level === 'insufficient_data') continue;
        const resolved = difference(baseline, assessment)
          .filter(factor => !assessment.uncertainFactors.includes(factor.code));
        if (size === 1 && resolved.length) {
          const candidate = candidates[0]!;
          verifiedChanges.push({ parameter: candidate.parameter, value: candidate.value, resolved });
        }
        if (!improved && lowersLevel(baseline.level, assessment.level)) {
          options.push({ change, assessment, resolved, introduced: difference(assessment, baseline) });
          successfulSets.push(indices);
          improved = true;
        }
        if (improved && size > 1) break;
      }
    }
  }
  return { options, verifiedChanges };
}
