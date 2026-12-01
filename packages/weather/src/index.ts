import type { ForecastPoint, WeatherClimatology, WeatherDayResult, WeatherFieldProvenance, WeatherForecastCache,
  WeatherRouteSample, WeatherTripInput, WeatherTripPlan, WeatherTripResult, WeatherWarning } from '@remiel/contracts/weather';
import { climatologyAtSample, MANGYSTAU_CLIMATOLOGY } from './climatology.ts';
import { forecastAtSample, forecastCacheAge } from './forecast.ts';
import { coordinateKey, HOUR_MS, sampleWeatherRoute } from './route.ts';

export type * from '@remiel/contracts/weather';
export { climatologyAtSample, MANGYSTAU_CLIMATOLOGY } from './climatology.ts';
export { decodeForecastCache, fetchForecast, forecastCacheAge, FORECAST_MAX_AGE_MS } from './forecast.ts';
export type { FetchForecastOptions, WeatherFetch } from './forecast.ts';
export { sampleWeatherRoute } from './route.ts';

export const OPEN_METEO_ATTRIBUTION = {
  label: 'Weather data by Open-Meteo.com',
  url: 'https://open-meteo.com/',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
} as const;

const FORECAST_METHOD = {
  temp_c: 'Route maximum of temperatures interpolated between forecast hours at estimated passage times',
  gust_m_s: 'Route maximum of modelled hourly peak gusts covering estimated passage times',
  rain_72h_mm: 'Route maximum of modelled precipitation over 72 complete hours before estimated passage times',
} satisfies Record<keyof WeatherTripInput, string>;
const CLIMATOLOGY_METHOD = {
  temp_c: 'Route maximum of climatological mean daily highs by local month',
  gust_m_s: 'Route maximum of climatological p90 of daily peak gusts by local month',
  rain_72h_mm: 'Route maximum of climatological p90 of three-day precipitation by local month',
} satisfies Record<keyof WeatherTripInput, string>;

const NO_DATA: WeatherTripInput = Object.freeze({ temp_c: null, gust_m_s: null, rain_72h_mm: null });

function routeMaximum(samples: readonly WeatherTripInput[]): WeatherTripInput {
  const maximum = (key: keyof WeatherTripInput): number | null => {
    const values = samples.map(sample => sample[key]);
    return values.every(value => value !== null) ? Math.max(...values) : null;
  };
  return { temp_c: maximum('temp_c'), gust_m_s: maximum('gust_m_s'), rain_72h_mm: maximum('rain_72h_mm') };
}

function provenance(
  weather: WeatherTripInput, source: string, methods: Record<keyof WeatherTripInput, string>, confidence: 'medium' | 'low',
): WeatherTripResult['provenance'] {
  const field = (key: keyof WeatherTripInput): WeatherFieldProvenance => weather[key] === null
    ? { status: 'unknown', source: null, method: null, confidence: null }
    : { status: 'inferred', source, method: methods[key], confidence };
  return { temp_c: field('temp_c'), gust_m_s: field('gust_m_s'), rain_72h_mm: field('rain_72h_mm') };
}

type Key = keyof WeatherTripInput;
const KEYS: readonly Key[] = ['temp_c', 'gust_m_s', 'rain_72h_mm'];

function climatologyValues(climatology: WeatherClimatology, sample: WeatherRouteSample): WeatherTripInput | null {
  const value = climatologyAtSample(climatology, sample);
  return value && {
    temp_c: value.mean_daily_max_c, gust_m_s: value.gust_daily_max_p90_m_s, rain_72h_mm: value.rain_72h_p90_mm,
  };
}

/** The worst value of each field on each trip day, when the samples carry days. */
function byDay(samples: readonly WeatherRouteSample[], values: readonly WeatherTripInput[]): WeatherDayResult[] | undefined {
  if (!samples.length || samples.some(sample => sample.day === undefined)) return undefined;
  const days = [...new Set(samples.map(sample => sample.day!))].sort((a, b) => a - b);
  return days.map(day => ({ day, weather: routeMaximum(values.filter((_, index) => samples[index]!.day === day)) }));
}

/** A sample passed after the last hour of its forecast point: beyond the forecast horizon. */
function beyondHorizon(point: ForecastPoint | undefined, sample: WeatherRouteSample): boolean {
  return !!point && sample.atMs > point.firstHourMs + (point.hours.length - 1) * HOUR_MS;
}

/** Pick the worst sampled value for each raw ТЗ field and retain the source and cache age separately. */
export function weatherForTrip(
  plan: WeatherTripPlan, data?: WeatherForecastCache | WeatherClimatology | null,
): WeatherTripResult {
  const samples = sampleWeatherRoute(plan);
  const warnings: WeatherWarning[] = [];
  const cache = data?.kind === 'forecast' ? forecastCacheAge(data, plan.nowMs) : null;
  const climatology = data?.kind === 'climatology' ? data : MANGYSTAU_CLIMATOLOGY;
  if (data?.kind === 'forecast' && cache) {
    if (cache.stale) warnings.push('stale_forecast');
    const points = new Map(data.points.map(point => [coordinateKey(point.coordinates), point]));
    const forecasts = samples.map(sample => forecastAtSample(points.get(coordinateKey(sample.coordinates)), sample));
    if (forecasts.some(values => Object.values(values).some(value => value !== null))) {
      // A long or late trip runs past the forecast's last hour: those points take the climatology, said so.
      const filled = new Set<Key>();
      const values = forecasts.map((forecast, index) => {
        const sample = samples[index]!;
        if (!beyondHorizon(points.get(coordinateKey(sample.coordinates)), sample)) return forecast;
        const normal = climatologyValues(climatology, sample);
        const out = { ...forecast };
        for (const key of KEYS) {
          if (out[key] === null && normal && normal[key] !== null) {
            out[key] = normal[key];
            filled.add(key);
          }
        }
        return out;
      });
      const weather = routeMaximum(values);
      if (filled.size) warnings.push('climatology_fill');
      if (Object.values(weather).some(value => value === null)) warnings.push('forecast_incomplete');
      const forecastSource = `Open-Meteo / ECMWF IFS (${data.model})`;
      const days = byDay(samples, values);
      return {
        weather, source: 'cached_forecast', cache, climatologyPeriod: filled.size ? climatology.period : null, warnings,
        provenance: mixedProvenance(weather, filled, forecastSource, climatology.source, cache.stale ? 'low' : 'medium'),
        ...(days ? { days } : {}),
      };
    }
    warnings.push('forecast_not_applicable');
  }

  const normals = samples.map(sample => climatologyValues(climatology, sample));
  if (normals.every(value => value !== null)) {
    const values = normals as WeatherTripInput[];
    const weather = routeMaximum(values);
    warnings.push('climatology_only');
    const days = byDay(samples, values);
    return {
      weather, source: 'climatology', cache, climatologyPeriod: climatology.period, warnings,
      provenance: provenance(weather, climatology.source, CLIMATOLOGY_METHOD, 'low'),
      ...(days ? { days } : {}),
    };
  }
  warnings.push('climatology_outside_grid');
  return {
    weather: NO_DATA, source: 'unavailable', cache, climatologyPeriod: null, warnings,
    provenance: provenance(NO_DATA, climatology.source, CLIMATOLOGY_METHOD, 'low'),
  };
}

/** Forecast provenance per field; a field that took climatology beyond the horizon names both sources. */
function mixedProvenance(
  weather: WeatherTripInput, filled: ReadonlySet<Key>, forecastSource: string, climatologySource: string,
  confidence: 'medium' | 'low',
): WeatherTripResult['provenance'] {
  const field = (key: Key): WeatherFieldProvenance => {
    if (weather[key] === null) return { status: 'unknown', source: null, method: null, confidence: null };
    if (!filled.has(key)) return { status: 'inferred', source: forecastSource, method: FORECAST_METHOD[key], confidence };
    return {
      status: 'inferred', source: `${forecastSource}; ${climatologySource}`, confidence: 'low',
      method: `${FORECAST_METHOD[key]}; points passed after the forecast's last hour: ${CLIMATOLOGY_METHOD[key].toLowerCase()}`,
    };
  };
  return { temp_c: field('temp_c'), gust_m_s: field('gust_m_s'), rain_72h_mm: field('rain_72h_mm') };
}
