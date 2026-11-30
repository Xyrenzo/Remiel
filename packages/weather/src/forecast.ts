import type { ForecastHour, ForecastPoint, WeatherCacheAge, WeatherCoordinate,
  WeatherForecastCache, WeatherRouteSample, WeatherTripInput, WeatherTripPlan } from '@remiel/contracts/weather';
import { coordinateKey, HOUR_MS, isCoordinate, isEpochMs, MAX_ROUTE_SAMPLES,
  sampleWeatherRoute, toRequestCoordinate } from './route.ts';

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const MODEL = 'ecmwf_ifs025';
const FORECAST_DAYS = 7;
const PAST_DAYS = 3;
const MAX_HOURS = (FORECAST_DAYS + PAST_DAYS) * 24;
export const FORECAST_MAX_AGE_MS = 6 * HOUR_MS;

export type WeatherFetch = (url: string, init: { signal: AbortSignal }) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

export interface FetchForecastOptions {
  readonly fetch: WeatherFetch;
  readonly now: () => number;
  readonly timeoutMs?: number;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function field(value: unknown, minimum = -Infinity): value is number | null {
  return value === null || (finite(value) && value >= minimum);
}

/** The forecast and its body share one deadline. Pass browser fetch or a test double. */
export async function fetchForecast(plan: WeatherTripPlan, options: FetchForecastOptions): Promise<WeatherForecastCache> {
  const samples = sampleWeatherRoute(plan);
  const points = [...new Map(samples.map(({ coordinates }) =>
    [coordinateKey(coordinates), toRequestCoordinate(coordinates)])).values()];
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({
    latitude: points.map(point => point[1]).join(','),
    longitude: points.map(point => point[0]).join(','),
    models: MODEL,
    hourly: 'temperature_2m,wind_gusts_10m,precipitation',
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
    timezone: 'GMT',
    timeformat: 'unixtime',
    temperature_unit: 'celsius',
    wind_speed_unit: 'ms',
    precipitation_unit: 'mm',
  }).toString();

  const timeoutMs = options.timeoutMs ?? 8_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError('Invalid forecast timeout');
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Open-Meteo forecast request timed out'));
      controller.abort();
    }, timeoutMs);
  });
  try {
    const request = async () => {
      const response = await options.fetch(url.toString(), { signal: controller.signal });
      if (!response.ok) throw new Error(`Open-Meteo forecast request returned HTTP ${response.status}`);
      return response.json();
    };
    const payload = await Promise.race([request(), timeout]);
    const rows = Array.isArray(payload) ? payload : [payload];
    if (rows.length !== points.length) throw new Error('Open-Meteo returned an unexpected number of locations');
    const fetchedAtMs = options.now();
    if (!isEpochMs(fetchedAtMs)) throw new RangeError('Invalid forecast fetch timestamp');
    return {
      kind: 'forecast',
      version: 1,
      fetchedAtMs,
      model: MODEL,
      points: points.map((point, index) => parsePoint(rows[index], point, index)),
    };
  } finally {
    clearTimeout(timer);
  }
}

function parsePoint(value: unknown, coordinates: WeatherCoordinate, index: number): ForecastPoint {
  const row = object(value);
  const units = object(row?.hourly_units);
  const hourly = object(row?.hourly);
  const modelCoordinates = [row?.longitude, row?.latitude];
  const locationId = row?.location_id;
  const error = new Error(`Invalid Open-Meteo hourly data at location ${index + 1}`);
  if (!row || !hourly || !units || !isCoordinate(modelCoordinates)
    || (locationId !== undefined && locationId !== index)
    || units.time !== 'unixtime'
    || (units.temperature_2m !== '°C' && units.temperature_2m !== '°F')
    || (units.wind_gusts_10m !== 'm/s' && units.wind_gusts_10m !== 'km/h')
    || units.precipitation !== 'mm') throw error;

  const { time, temperature_2m: temperature, wind_gusts_10m: gust, precipitation } = hourly;
  if (!Array.isArray(time) || !time.length || time.length > MAX_HOURS
    || !Array.isArray(temperature) || !Array.isArray(gust) || !Array.isArray(precipitation)
    || [temperature, gust, precipitation].some(series => series.length !== time.length)) throw error;
  const firstHourMs = typeof time[0] === 'number' ? time[0] * 1000 : NaN;
  if (!isEpochMs(firstHourMs) || firstHourMs % HOUR_MS !== 0) throw error;
  const hours = time.map((second, hour): ForecastHour => {
    const temp = temperature[hour];
    const wind = gust[hour];
    const rain = precipitation[hour];
    if (second !== firstHourMs / 1000 + hour * 3600 || !field(temp)
      || !field(wind, 0) || !field(rain, 0)) throw error;
    const convertedTemp = temp === null || units.temperature_2m === '°C' ? temp : (temp - 32) * (5 / 9);
    const convertedGust = wind === null || units.wind_gusts_10m === 'm/s' ? wind : wind / 3.6;
    return { temp_c: convertedTemp, gust_m_s: convertedGust, precipitation_mm: rain };
  });
  return { coordinates, modelCoordinates, firstHourMs, hours };
}

/** Invalid or incompatible persisted records are treated as absent. */
export function decodeForecastCache(serialized: string | null): WeatherForecastCache | null {
  if (serialized === null) return null;
  try {
    const value: unknown = JSON.parse(serialized);
    const cache = object(value);
    if (cache?.kind !== 'forecast' || cache.version !== 1 || cache.model !== MODEL
      || !isEpochMs(cache.fetchedAtMs) || !Array.isArray(cache.points) || !cache.points.length
      || cache.points.length > MAX_ROUTE_SAMPLES || !cache.points.every(validCachedPoint)) return null;
    const keys = cache.points.map(point => coordinateKey(point.coordinates));
    if (new Set(keys).size !== keys.length) return null;
    return { kind: 'forecast', version: 1, fetchedAtMs: cache.fetchedAtMs, model: MODEL, points: cache.points };
  } catch {
    return null;
  }
}

function validCachedPoint(value: unknown): value is ForecastPoint {
  const point = object(value);
  return isCoordinate(point?.coordinates) && isCoordinate(point.modelCoordinates)
    && isEpochMs(point.firstHourMs) && point.firstHourMs % HOUR_MS === 0
    && Array.isArray(point.hours) && point.hours.length > 0 && point.hours.length <= MAX_HOURS
    && point.hours.every(value => {
      const hour = object(value);
      return !!hour && field(hour.temp_c) && field(hour.gust_m_s, 0) && field(hour.precipitation_mm, 0);
    });
}

export function forecastCacheAge(cache: WeatherForecastCache, nowMs: number): WeatherCacheAge {
  if (!isEpochMs(nowMs)) throw new RangeError('Invalid forecast evaluation timestamp');
  const signedAge = nowMs - cache.fetchedAtMs;
  const ageMs = signedAge >= 0 ? signedAge : null;
  return { fetchedAtMs: cache.fetchedAtMs, ageMs, stale: ageMs === null || ageMs >= FORECAST_MAX_AGE_MS };
}

/** 72 completed buckets. Open-Meteo labels precipitation by the bucket's ending hour. */
function precipitation72h(hours: ForecastPoint['hours'], last: number): number | null {
  if (last < 71 || last >= hours.length) return null;
  let millimetreThousandths = 0;
  for (let hour = last - 71; hour <= last; hour++) {
    const amount = hours[hour]?.precipitation_mm;
    if (amount === null || amount === undefined) return null;
    millimetreThousandths += Math.round(amount * 1000);
  }
  return millimetreThousandths / 1000;
}

export function forecastAtSample(
  point: ForecastPoint | undefined, sample: WeatherRouteSample,
): WeatherTripInput {
  if (!point) return { temp_c: null, gust_m_s: null, rain_72h_mm: null };
  const slot = (sample.atMs - point.firstHourMs) / HOUR_MS;
  const first = Math.floor(slot);
  const a = point.hours[first]?.temp_c ?? null;
  const b = point.hours[Math.ceil(slot)]?.temp_c ?? null;
  return {
    temp_c: a === null || b === null ? null : a + (b - a) * (slot - first),
    gust_m_s: point.hours[Math.ceil(slot)]?.gust_m_s ?? null,
    rain_72h_mm: precipitation72h(point.hours, first),
  };
}
