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

/** Evenly spaced by distance along the polyline, with travel times proportional to distance. */
export function sampleWeatherRoute(plan: WeatherTripPlan): WeatherRouteSample[] {
  const { route, departureAtMs, arrivalAtMs, nowMs } = plan;
  if (!route.length || !route.every(isCoordinate) || !isEpochMs(departureAtMs)
    || !isEpochMs(arrivalAtMs) || !isEpochMs(nowMs) || arrivalAtMs < departureAtMs) {
    throw new RangeError('Weather sampling requires a route and valid departure, arrival, and evaluation times');
  }
  const start = route[0]!;
  const destination = route.at(-1)!;
  const duration = arrivalAtMs - departureAtMs;
  let totalKm = 0;
  const segments = route.slice(1).flatMap((to, index) => {
    const from = route[index]!;
    const lengthKm = distanceKm(from, to);
    if (lengthKm === 0) return [];
    const startKm = totalKm;
    totalKm += lengthKm;
    return [{ from, to, lengthKm, startKm, endKm: totalKm }];
  });

  const intervalCount = Math.min(MAX_ROUTE_SAMPLES - 1,
    Math.ceil(Math.max(totalKm / SAMPLE_SPACING_KM, duration / HOUR_MS)));
  const samples: WeatherRouteSample[] = [{ coordinates: start, atMs: departureAtMs }];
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
    });
  }
  samples.push({ coordinates: destination, atMs: arrivalAtMs });
  return samples;
}

export function toRequestCoordinate([longitude, latitude]: WeatherCoordinate): WeatherCoordinate {
  return [Number(longitude.toFixed(4)), Number(latitude.toFixed(4))];
}

export function coordinateKey(point: WeatherCoordinate): string {
  return toRequestCoordinate(point).join(',');
}
