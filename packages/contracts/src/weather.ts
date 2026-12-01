/** Longitude, latitude in decimal degrees, in the same order as GeoJSON. */
export type WeatherCoordinate = readonly [longitude: number, latitude: number];

/** One leg of the planned trip between two of its points, with its own departure and arrival. */
export interface WeatherLegPlan {
  /** Trip day number (the trip input's `day`). */
  readonly day: number;
  readonly route: readonly WeatherCoordinate[];
  readonly departureAtMs: number;
  readonly arrivalAtMs: number;
}

export interface WeatherTripPlan {
  /** Geometry of the planned route, including its start and destination. */
  readonly route: readonly WeatherCoordinate[];
  readonly departureAtMs: number;
  readonly arrivalAtMs: number;
  /** Injected evaluation time. All timestamps are Unix milliseconds. */
  readonly nowMs: number;
  /**
   * The legs with their own times. With them, passage times follow each leg, so stops and nights between
   * legs are not spread over the drive, and the result also has the weather of each day.
   */
  readonly legs?: readonly WeatherLegPlan[];
}

export interface WeatherRouteSample {
  readonly coordinates: WeatherCoordinate;
  readonly atMs: number;
  /** Trip day of the leg the sample lies on, when the plan has legs. */
  readonly day?: number;
}

export interface ForecastHour {
  readonly temp_c: number | null;
  readonly gust_m_s: number | null;
  /** Total liquid-equivalent precipitation in the hour ending at this timestamp. */
  readonly precipitation_mm: number | null;
}

export interface ForecastPoint {
  readonly coordinates: WeatherCoordinate;
  readonly modelCoordinates: WeatherCoordinate;
  readonly firstHourMs: number;
  /** Contiguous UTC hours beginning at firstHourMs. */
  readonly hours: readonly ForecastHour[];
}

export interface WeatherForecastCache {
  readonly kind: 'forecast';
  readonly version: 1;
  readonly fetchedAtMs: number;
  readonly model: 'ecmwf_ifs025';
  readonly points: readonly ForecastPoint[];
}

export interface MonthlyWeatherNormals {
  readonly mean_daily_min_c: number;
  readonly mean_daily_max_c: number;
  readonly gust_daily_max_p90_m_s: number;
  readonly wet_days_per_month: number;
  readonly rain_72h_p90_mm: number;
}

export interface WeatherClimatology {
  readonly kind: 'climatology';
  readonly version: 1;
  readonly source: string;
  readonly period: { readonly startYear: number; readonly endYear: number };
  readonly latitudes: readonly number[];
  readonly longitudes: readonly number[];
  /** Rectangular grid in row-major order, latitude first, sorted ascending on both axes. */
  readonly points: readonly {
    readonly coordinates: { readonly latitude: number; readonly longitude: number };
    readonly modelCoordinates: { readonly latitude: number; readonly longitude: number };
    /** January through December. */
    readonly months: readonly MonthlyWeatherNormals[];
  }[];
}

/** Raw ТЗ weather input values. Competition's WeatherValues type is the parsed decimal-string form. */
export interface WeatherTripInput {
  readonly temp_c: number | null;
  readonly gust_m_s: number | null;
  readonly rain_72h_mm: number | null;
}

export interface WeatherCacheAge {
  readonly fetchedAtMs: number;
  /** Null if the device clock is behind the fetch timestamp. */
  readonly ageMs: number | null;
  readonly stale: boolean;
}

export type WeatherFieldProvenance = {
  readonly status: 'inferred';
  readonly source: string;
  readonly method: string;
  readonly confidence: 'medium' | 'low';
} | {
  readonly status: 'unknown';
  readonly source: null;
  readonly method: null;
  readonly confidence: null;
};

/** `climatology_fill`: route points passed after the forecast's last hour take the climatology instead. */
export type WeatherWarning = 'stale_forecast' | 'forecast_not_applicable' | 'forecast_incomplete'
  | 'climatology_only' | 'climatology_outside_grid' | 'climatology_fill';

/** The weather of one trip day: the worst value of the samples on that day's legs. */
export interface WeatherDayResult {
  readonly day: number;
  readonly weather: WeatherTripInput;
}

export interface WeatherTripResult {
  readonly weather: WeatherTripInput;
  readonly provenance: Readonly<Record<keyof WeatherTripInput, WeatherFieldProvenance>>;
  readonly source: 'cached_forecast' | 'climatology' | 'unavailable';
  readonly cache: WeatherCacheAge | null;
  readonly climatologyPeriod: WeatherClimatology['period'] | null;
  readonly warnings: readonly WeatherWarning[];
  /** Per trip day, ascending, when the plan has legs. */
  readonly days?: readonly WeatherDayResult[];
}
