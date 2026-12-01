import type { WeatherCoordinate, WeatherRouteSample, WeatherTripPlan } from '@remiel/contracts/weather';

export const HOUR_MS = 3_600_000;
export const MAX_ROUTE_SAMPLES = 24;
const SAMPLE_SPACING_KM = 35;
const TO_RADIANS = Math.PI / 180;

export function isEpochMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) < 8.64e15 - 7 * 24 * HOUR_MS;
}

export function isCoordinate(value: unknown): value is WeatherCoordinate {
  return Array.isArray(value) && value.length === 2
    && typeof value[0] === 'number' && Math.abs(value[0]) <= 180
    && typeof value[1] === 'number' && Math.abs(value[1]) <= 90;
}

function longitudeDelta(from: number, to: number): number {
  return (to - from + 540) % 360 - 180;
}

function distanceKm(from: WeatherCoordinate, to: WeatherCoordinate): number {
  const latitudeDelta = (to[1] - from[1]) * TO_RADIANS;
  const lonDelta = longitudeDelta(from[0], to[0]) * TO_RADIANS;
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(from[1] * TO_RADIANS) * Math.cos(to[1] * TO_RADIANS) * Math.sin(lonDelta / 2) ** 2;
  return 2 * 6_371 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

function interpolateCoordinate(from: WeatherCoordinate, to: WeatherCoordinate, fraction: number): WeatherCoordinate {
  const longitude = from[0] + longitudeDelta(from[0], to[0]) * fraction;
  const wrapped = longitude < -180 || longitude > 180 ? (longitude + 540) % 360 - 180 : longitude;
  return [wrapped, from[1] + (to[1] - from[1]) * fraction];
}

function validTimes(departureAtMs: number, arrivalAtMs: number): boolean {
  return isEpochMs(departureAtMs) && isEpochMs(arrivalAtMs) && arrivalAtMs >= departureAtMs;
}

type Segment = { from: WeatherCoordinate; to: WeatherCoordinate; lengthKm: number; startKm: number; endKm: number };

function segmentsOf(route: readonly WeatherCoordinate[]): { segments: Segment[]; totalKm: number } {
  let totalKm = 0;
  const segments = route.slice(1).flatMap((to, index) => {
    const from = route[index]!;
    const lengthKm = distanceKm(from, to);
    if (lengthKm === 0) return [];
    const startKm = totalKm;
    totalKm += lengthKm;
    return [{ from, to, lengthKm, startKm, endKm: totalKm }];
  });
  return { segments, totalKm };
}

/** Intervals a stretch would get on its own: one per 35 km or per hour, whichever is more. */
function wantedIntervals(totalKm: number, durationMs: number): number {
  return Math.ceil(Math.max(totalKm / SAMPLE_SPACING_KM, durationMs / HOUR_MS));
}

/** `intervalCount` + 1 samples evenly spaced by distance, times proportional to distance, both ends exact. */
function samplePolyline(
  route: readonly WeatherCoordinate[], departureAtMs: number, arrivalAtMs: number, intervalCount: number,
  extra: { day?: number } = {},
): WeatherRouteSample[] {
  const start = route[0]!;
  const destination = route.at(-1)!;
  const duration = arrivalAtMs - departureAtMs;
  const { segments, totalKm } = segmentsOf(route);
  const samples: WeatherRouteSample[] = [{ coordinates: start, atMs: departureAtMs, ...extra }];
  if (intervalCount === 0) return samples;

  let segmentIndex = 0;
  for (let interval = 1; interval < intervalCount; interval++) {
    const fraction = interval / intervalCount;
    const pathKm = totalKm * fraction;
    while (segments[segmentIndex] && segments[segmentIndex]!.endKm < pathKm) segmentIndex++;
    const segment = segments[segmentIndex];
    samples.push({
      coordinates: segment
        ? interpolateCoordinate(segment.from, segment.to, (pathKm - segment.startKm) / segment.lengthKm)
        : start,
      atMs: departureAtMs + Math.round(duration * fraction),
      ...extra,
    });
  }
  samples.push({ coordinates: destination, atMs: arrivalAtMs, ...extra });
  return samples;
}

/** Evenly spaced by distance along the polyline, with travel times proportional to distance. */
export function sampleWeatherRoute(plan: WeatherTripPlan): WeatherRouteSample[] {
  const { route, departureAtMs, arrivalAtMs, nowMs } = plan;
  if (!route.length || !route.every(isCoordinate) || !validTimes(departureAtMs, arrivalAtMs) || !isEpochMs(nowMs)) {
    throw new RangeError('Weather sampling requires a route and valid departure, arrival, and evaluation times');
  }
  const legs = plan.legs ?? [];
  // Each leg keeps its own times, so a stop or a night between legs is not spread over the drive. Every leg has
  // at least its two ends; the budget of points is shared out by need. Too many legs fall back to the whole route.
  if (legs.length && legs.length * 2 <= MAX_ROUTE_SAMPLES) {
    if (!legs.every(leg => leg.route.length && leg.route.every(isCoordinate) && Number.isInteger(leg.day)
      && validTimes(leg.departureAtMs, leg.arrivalAtMs))) {
      throw new RangeError('Weather sampling requires every leg to have a route, a day and valid times');
    }
    const wanted = legs.map(leg => Math.max(1, wantedIntervals(segmentsOf(leg.route).totalKm, leg.arrivalAtMs - leg.departureAtMs)));
    // A leg of k intervals has k + 1 points, so at most MAX_ROUTE_SAMPLES distinct points in all.
    const budget = MAX_ROUTE_SAMPLES - legs.length;
    let counts = wanted;
    const total = wanted.reduce((sum, count) => sum + count, 0);
    if (total > budget) {
      counts = wanted.map(count => Math.max(1, Math.floor(count * budget / total)));
      while (counts.reduce((sum, count) => sum + count, 0) > budget) {
        const largest = counts.indexOf(Math.max(...counts));
        counts[largest]! -= 1;
      }
    }
    return legs.flatMap((leg, index) =>
      samplePolyline(leg.route, leg.departureAtMs, leg.arrivalAtMs, counts[index]!, { day: leg.day }));
  }
  const { totalKm } = segmentsOf(route);
  const intervalCount = Math.min(MAX_ROUTE_SAMPLES - 1, wantedIntervals(totalKm, arrivalAtMs - departureAtMs));
  return samplePolyline(route, departureAtMs, arrivalAtMs, intervalCount);
}

export function toRequestCoordinate([longitude, latitude]: WeatherCoordinate): WeatherCoordinate {
  return [Number(longitude.toFixed(4)), Number(latitude.toFixed(4))];
}

export function coordinateKey(point: WeatherCoordinate): string {
  return toRequestCoordinate(point).join(',');
}
