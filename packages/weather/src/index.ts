import type { WeatherClimatology, WeatherFieldProvenance, WeatherForecastCache, WeatherTripInput,
  WeatherTripPlan, WeatherTripResult, WeatherWarning } from '@remiel/contracts/weather';
import { climatologyAtSample, MANGYSTAU_CLIMATOLOGY } from './climatology.ts';
import { forecastAtSample, forecastCacheAge } from './forecast.ts';
import { coordinateKey, sampleWeatherRoute } from './route.ts';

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

/** Pick the worst sampled value for each raw ТЗ field and retain the source and cache age separately. */
export function weatherForTrip(
  plan: WeatherTripPlan, data?: WeatherForecastCache | WeatherClimatology | null,
): WeatherTripResult {
  const samples = sampleWeatherRoute(plan);
  const warnings: WeatherWarning[] = [];
  const cache = data?.kind === 'forecast' ? forecastCacheAge(data, plan.nowMs) : null;
  if (data?.kind === 'forecast' && cache) {
    if (cache.stale) warnings.push('stale_forecast');
    const points = new Map(data.points.map(point => [coordinateKey(point.coordinates), point]));
    const weather = routeMaximum(samples.map(sample =>
      forecastAtSample(points.get(coordinateKey(sample.coordinates)), sample)));
    if (Object.values(weather).some(value => value !== null)) {
      if (Object.values(weather).some(value => value === null)) warnings.push('forecast_incomplete');
      return {
        weather, source: 'cached_forecast', cache, climatologyPeriod: null, warnings,
        provenance: provenance(weather, `Open-Meteo / ECMWF IFS (${data.model})`, FORECAST_METHOD, cache.stale ? 'low' : 'medium'),
      };
    }
    warnings.push('forecast_not_applicable');
  }

  const climatology = data?.kind === 'climatology' ? data : MANGYSTAU_CLIMATOLOGY;
  const normals = samples.map(sample => climatologyAtSample(climatology, sample));
  if (normals.every(value => value !== null)) {
    const weather = routeMaximum(normals.map(value => ({
      temp_c: value.mean_daily_max_c,
      gust_m_s: value.gust_daily_max_p90_m_s,
      rain_72h_mm: value.rain_72h_p90_mm,
    })));
    warnings.push('climatology_only');
    return {
      weather, source: 'climatology', cache, climatologyPeriod: climatology.period, warnings,
      provenance: provenance(weather, climatology.source, CLIMATOLOGY_METHOD, 'low'),
    };
  }
  warnings.push('climatology_outside_grid');
  return {
    weather: NO_DATA, source: 'unavailable', cache, climatologyPeriod: null, warnings,
    provenance: provenance(NO_DATA, climatology.source, CLIMATOLOGY_METHOD, 'low'),
  };
}
