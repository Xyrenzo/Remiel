import { FOUR_WD_VALUES, TWO_WD_VALUES } from '@remiel/contracts';
import type { TripInput, WeatherOverride, WeatherValues } from '@remiel/contracts';
import type { LegEvaluation, TripEvaluation } from '../model/index.ts';
import { nano, SCALE } from '../num/index.ts';

type Check = (value: unknown) => boolean;
const text: Check = value => typeof value === 'string' && value.trim().length > 0;
const list: Check = Array.isArray;
const count: Check = value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const decimal: Check = value => nano(value) !== null;
const nonnegative: Check = value => (nano(value) ?? -1) >= 0;
const positive: Check = value => (nano(value) ?? 0) > 0;
const fraction: Check = value => {
  const parsed = nano(value);
  return parsed !== null && parsed >= 0 && parsed <= SCALE;
};
const instant: Check = value => {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?\+05:00$/.test(value)) return false;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) &&
    new Date(epoch + 5 * 60 * 60 * 1_000).toISOString().slice(0, 16) === value.slice(0, 16);
};
const coordinates: Check = value => Array.isArray(value) && value.length === 2 &&
  Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
const drive: Check = value => typeof value === 'string' &&
  (FOUR_WD_VALUES.includes(value.trim().toLowerCase()) || TWO_WD_VALUES.includes(value.trim().toLowerCase()));

/** Canonical field paths and corresponding quotes from the trip format in ТЗ §5. */
export const MANDATORY_FIELDS = {
  trip_id: { quote: 'ID поездки', check: text },
  days: { quote: 'дни', check: list },
  'days[].day': { quote: 'дни', check: count },
  'days[].nodes': { quote: 'обязательные узлы', check: (value: unknown) => Array.isArray(value) && value.every(text) },
  'days[].start_at': { quote: 'время старта', check: instant },
  'days[].stops': { quote: 'остановки', check: list },
  'days[].stops[].node': { quote: 'остановки', check: text },
  'days[].stops[].duration_min': { quote: 'остановки', check: nonnegative },
  points: { quote: 'типы точек', check: list },
  'points[].type': { quote: 'типы точек', check: text },
  parkings: { quote: 'стоянки с координатами и расстоянием до обрыва', check: list },
  'parkings[].coordinates': { quote: 'стоянки с координатами', check: coordinates },
  'parkings[].cliff_distance_m': { quote: 'расстоянием до обрыва', check: nonnegative },
  'vehicle.drive': { quote: 'машина (привод', check: drive },
  'vehicle.full_range_km': { quote: 'запас хода', check: positive },
  'vehicle.fuel_fraction': { quote: 'доля топлива)', check: fraction },
  vehicles: { quote: 'число машин', check: count },
  people: { quote: 'и людей', check: count },
  water_l: { quote: 'вода', check: nonnegative },
  'weather.temp_c': { quote: 'погода по дням и участкам (температура', check: decimal },
  'weather.gust_m_s': { quote: 'порывы', check: nonnegative },
  'weather.rain_72h_mm': { quote: 'осадки за 72 ч)', check: nonnegative },
  fuel_stations: { quote: 'доступные заправки', check: list },
  permit_zones: { quote: 'зоны с пропуском', check: list },
  sacred_points: { quote: 'сакральные точки', check: list },
} satisfies Record<string, { quote: string; check: Check }>;

const weatherKeys = ['temp_c', 'gust_m_s', 'rain_72h_mm'] as const;

function matchingSegment(entries: WeatherOverride[] | undefined, leg: LegEvaluation | undefined) {
  return leg && entries?.find(entry => entry.edge === undefined &&
    (entry.segment === leg.id || (entry.from === leg.from && entry.to === leg.to)));
}

function fallbackWeather(trip: TripInput, dayIndex: number, leg?: LegEvaluation): (WeatherValues | null | undefined)[] {
  const day = trip.days[dayIndex];
  const byDay = trip.weather?.days?.find(weather => weather.day === day?.day);
  return [
    matchingSegment(day?.weather?.segments, leg), matchingSegment(byDay?.segments, leg),
    matchingSegment(trip.weather?.segments, leg), day?.weather, byDay, trip.weather,
  ];
}

function requiredIssue(path: string): boolean {
  if (path.startsWith('weather') || path.includes('.weather')) return false;
  const canonical = path.replace(/\[\d+\]/g, '[]').replace(/^(days\[\]\.)(points|parkings)/, '$2');
  if (Object.hasOwn(MANDATORY_FIELDS, canonical)) return true;
  return /^(?:days\[\]\.nodes|(?:points|parkings|fuel_stations|permit_zones|sacred_points))\[\](?:\.|$)/.test(canonical)
    || canonical === 'days[].stops[]';
}

/**
 * Read model diagnostics before defaults can erase omissions. Canonical field values also catch
 * invalid direct callers and weather is checked per evaluated leg (or day when it has no legs).
 */
export function findMissingFields(evaluation: TripEvaluation): string[] {
  const { input } = evaluation;
  // F-01 (progress/S12-QA.md): a collection key absent from the input means "none" (ТЗ T-001 «Заправок нет»).
  // `defaulted` is informational only; explicit null / unparseable values arrive as `issues`.
  const missing = new Set(evaluation.issues.map(issue => issue.path).filter(requiredIssue));
  function check(field: keyof typeof MANDATORY_FIELDS, value: unknown, path: string = field) {
    if (!MANDATORY_FIELDS[field].check(value)) missing.add(path);
  }

  function checkFallbackWeather(layers: (WeatherValues | null | undefined)[], path: string) {
    for (const key of weatherKeys) {
      const layer = layers.find(value => value && Object.hasOwn(value, key));
      check(`weather.${key}`, layer?.[key], `${path}.${key}`);
    }
  }

  for (const field of ['trip_id', 'days', 'vehicles', 'people', 'water_l'] as const) check(field, input[field]);
  // F-01: optional-by-example collections (absent from ТЗ T-001) — an absent key means none.
  const collection = (field: 'points' | 'parkings' | 'fuel_stations' | 'permit_zones' | 'sacred_points',
    value: unknown, path: string = field) => { if (value !== undefined) check(field, value, path); };
  for (const field of ['fuel_stations', 'permit_zones', 'sacred_points'] as const) collection(field, input[field]);
  for (const field of ['drive', 'full_range_km', 'fuel_fraction'] as const) {
    check(`vehicle.${field}`, input.vehicle?.[field]);
  }

  const anyDayPoints = input.days?.some(day => Array.isArray(day.points));
  const anyDayParkings = input.days?.some(day => Array.isArray(day.parkings));
  if (!anyDayPoints) collection('points', input.points);
  if (!anyDayParkings) collection('parkings', input.parkings);

  function checkPointsAndParkings(container: Pick<TripInput, 'points' | 'parkings'>, prefix: string) {
    container.points?.forEach((point, index) => check('points[].type', point?.type, `${prefix}points[${index}].type`));
    container.parkings?.forEach((parking, index) => {
      for (const field of ['coordinates', 'cliff_distance_m'] as const) {
        check(`parkings[].${field}`, parking?.[field], `${prefix}parkings[${index}].${field}`);
      }
    });
  }

  checkPointsAndParkings(input, '');
  input.days?.forEach((day, index) => {
    const prefix = `days[${index}].`;
    for (const field of ['day', 'nodes', 'start_at', 'stops'] as const) {
      check(`days[].${field}`, day[field], prefix + field);
    }
    day.stops?.forEach((stop, stopIndex) => {
      for (const field of ['node', 'duration_min'] as const) {
        check(`days[].stops[].${field}`, stop?.[field], `${prefix}stops[${stopIndex}].${field}`);
      }
    });
    if (!input.points && anyDayPoints) collection('points', day.points, prefix + 'points');
    checkPointsAndParkings(day, prefix);

    const legs = evaluation.days[index]?.legs;
    if (!legs?.length) checkFallbackWeather(fallbackWeather(input, index), `${prefix}weather`);
    for (const leg of legs ?? []) {
      if (!leg.edges.known || !leg.edges.value.length) {
        checkFallbackWeather(fallbackWeather(input, index, leg), `${prefix}weather.segments[${leg.id}]`);
        continue;
      }
      for (const edge of leg.edges.value) {
        for (const key of weatherKeys) {
          const weather = edge.weather[key];
          if (!weather.value.known) missing.add(weather.path || `${prefix}weather.edges[${edge.edge_id}].${key}`);
        }
      }
    }
  });
  if (!input.days?.length) checkFallbackWeather([input.weather], 'weather');
  return [...missing].sort();
}
