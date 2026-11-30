import type { MonthlyWeatherNormals, WeatherClimatology, WeatherRouteSample } from '@remiel/contracts/weather';
import dataset from '../data/mangystau-era5-1991-2020.json' with { type: 'json' };
import { HOUR_MS } from './route.ts';

export const MANGYSTAU_CLIMATOLOGY: WeatherClimatology = { ...dataset, kind: 'climatology', version: 1 };
const MANGYSTAU_OFFSET_MS = 5 * HOUR_MS;

function bracket(axis: readonly number[], value: number) {
  const upper = axis.findIndex(entry => entry >= value);
  if (upper === -1 || (upper === 0 && axis[upper] !== value)) return null;
  if (axis[upper] === value) return { lower: upper, upper, fraction: 0 };
  const lower = upper - 1;
  return { lower, upper, fraction: (value - axis[lower]!) / (axis[upper]! - axis[lower]!) };
}

/** Bilinear interpolation on the grid, in the month of the trip at fixed UTC+05:00. */
export function climatologyAtSample(
  climatology: WeatherClimatology, sample: WeatherRouteSample,
): MonthlyWeatherNormals | null {
  const [longitude, latitude] = sample.coordinates;
  const lat = bracket(climatology.latitudes, latitude);
  const lon = bracket(climatology.longitudes, longitude);
  if (!lat || !lon) return null;
  const month = new Date(sample.atMs + MANGYSTAU_OFFSET_MS).getUTCMonth();
  const width = climatology.longitudes.length;
  const southWest = climatology.points[lat.lower * width + lon.lower]?.months[month];
  const southEast = climatology.points[lat.lower * width + lon.upper]?.months[month];
  const northWest = climatology.points[lat.upper * width + lon.lower]?.months[month];
  const northEast = climatology.points[lat.upper * width + lon.upper]?.months[month];
  if (!southWest || !southEast || !northWest || !northEast) return null;

  const interpolate = (from: number, to: number, fraction: number) => from + (to - from) * fraction;
  const field = (key: keyof MonthlyWeatherNormals) => interpolate(
    interpolate(southWest[key], southEast[key], lon.fraction),
    interpolate(northWest[key], northEast[key], lon.fraction),
    lat.fraction,
  );
  return {
    mean_daily_min_c: field('mean_daily_min_c'),
    mean_daily_max_c: field('mean_daily_max_c'),
    gust_daily_max_p90_m_s: field('gust_daily_max_p90_m_s'),
    wet_days_per_month: field('wet_days_per_month'),
    rain_72h_p90_mm: field('rain_72h_p90_mm'),
  };
}
