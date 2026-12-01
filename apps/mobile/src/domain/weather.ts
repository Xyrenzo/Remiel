// Trip weather for the planned route (@remiel/weather). A fresh Open-Meteo forecast fills the empty
// weather fields by itself; a stale forecast or the ERA5 climatology is only a suggestion until the
// traveller accepts it. Values the traveller typed always win. The competition CLI is not involved:
// the app writes plain numbers into the trip record, as a hand-edited input would.
import { decodeForecastCache, fetchForecast, weatherForTrip } from "@remiel/weather";
import type { WeatherFetch, WeatherForecastCache, WeatherTripPlan, WeatherTripResult } from "@remiel/weather";
import type { RoutePreview } from "./engine.ts";
import type { KeyValue } from "../llm/ports.ts";

export type WeatherKey = "temperature" | "gust" | "rain";
export type WeatherValues = Record<WeatherKey, string>;

export const weatherKeys: readonly WeatherKey[] = ["temperature", "gust", "rain"];
const recordFields = { temperature: "temp_c", gust: "gust_m_s", rain: "rain_72h_mm" } as const;
const CACHE_PREFIX = "remiel.weather.v1";
const INDEX_KEY = "remiel.weather.index";
const MAX_CACHED_ROUTES = 6;
/** A forecast older than this is fetched again when the plan is opened online (stale limit is 6 h). */
export const REFRESH_AFTER_MS = 3_600_000;

export function weatherPlan(preview: RoutePreview, nowMs: number): WeatherTripPlan | null {
  const departureAtMs = Date.parse(preview.departureAt);
  const arrivalAtMs = Date.parse(preview.arrivalAt);
  if (!preview.geometry.length || !Number.isFinite(departureAtMs) || !Number.isFinite(arrivalAtMs)
    || arrivalAtMs < departureAtMs) return null;
  // Legs carry their own times, so stops and nights are not spread over the drive (and each day gets its weather).
  const legs = (preview.legs ?? []).map(leg => ({
    day: leg.day, route: leg.geometry, departureAtMs: Math.round(Date.parse(leg.departAt)), arrivalAtMs: Math.round(Date.parse(leg.arriveAt)),
  }));
  const timed = legs.length > 0 && legs.every(leg => leg.route.length && Number.isFinite(leg.departureAtMs)
    && Number.isFinite(leg.arrivalAtMs) && leg.arrivalAtMs >= leg.departureAtMs);
  return {
    route: preview.geometry, departureAtMs: Math.round(departureAtMs), arrivalAtMs: Math.round(arrivalAtMs),
    nowMs: Math.round(nowMs), ...(timed ? { legs } : {}),
  };
}

/**
 * What the forecast depends on, for every day of the trip: the nodes, the start and the stops of each day and the
 * drive type. `routeKey` names the cached forecast (the route), `requestKey` the lookup (route and times).
 */
export function tripWeatherKeys(route: { days: readonly Record<string, unknown>[]; vehicle?: unknown } | null): { routeKey: string; requestKey: string } {
  if (!route?.days.length) return { routeKey: "", requestKey: "" };
  const nodes = route.days.map(day => (Array.isArray(day.nodes) ? day.nodes : []).map(String).join("-"));
  const drive = String((route.vehicle as { drive?: unknown } | undefined)?.drive ?? "");
  const times = route.days.map(day => [String(day.start_at ?? ""), JSON.stringify(day.stops ?? [])]);
  return { routeKey: nodes.join("|"), requestKey: JSON.stringify([nodes, times, drive]) };
}

/**
 * Per-day weather into a trip of several days, for the fields the traveller did not type: each day then carries
 * its own forecast, not the worst value of the whole trip. A one-day trip is left as it is.
 */
export function withDayWeather<T extends { days: Record<string, unknown>[] }>(
  trip: T, result: WeatherTripResult | null, origins: Record<WeatherKey, FieldOrigin>, applied: boolean,
): T {
  if (!result?.days || trip.days.length < 2 || !applied) return trip;
  const days = trip.days.map(day => {
    const found = result.days!.find(entry => entry.day === Number(day.day));
    if (!found) return day;
    const weather: Record<string, number> = {};
    for (const key of weatherKeys) {
      const value = found.weather[recordFields[key]];
      if (origins[key] !== "manual" && origins[key] !== "none" && value !== null) weather[recordFields[key]] = value;
    }
    return Object.keys(weather).length ? { ...day, weather: { ...(day.weather as object | undefined), ...weather } } : day;
  });
  return { ...trip, days };
}

function read(storage: KeyValue, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** The cached forecast for this route, if one was fetched. */
export function cachedForecast(storage: KeyValue, routeKey: string): WeatherForecastCache | null {
  return decodeForecastCache(read(storage, `${CACHE_PREFIX}.${routeKey}`));
}

/** Keeps the forecasts of the last few routes; the oldest is emptied. */
export function saveForecast(storage: KeyValue, routeKey: string, cache: WeatherForecastCache) {
  try {
    const stored: unknown = JSON.parse(read(storage, INDEX_KEY) ?? "[]");
    const index = [routeKey, ...(Array.isArray(stored) ? stored : [])
      .filter((entry): entry is string => typeof entry === "string" && entry !== routeKey)];
    for (const dropped of index.slice(MAX_CACHED_ROUTES)) storage.setItem(`${CACHE_PREFIX}.${dropped}`, "");
    storage.setItem(INDEX_KEY, JSON.stringify(index.slice(0, MAX_CACHED_ROUTES)));
    storage.setItem(`${CACHE_PREFIX}.${routeKey}`, JSON.stringify(cache));
  } catch {
    // Storage is full or blocked: the forecast still applies for this launch.
  }
}

export function forecastNeedsRefresh(result: WeatherTripResult): boolean {
  return result.source !== "cached_forecast" || result.warnings.includes("forecast_incomplete")
    || !result.cache || result.cache.ageMs === null || result.cache.ageMs >= REFRESH_AFTER_MS;
}

/** A fresh forecast applies by itself; anything older or seasonal waits for the traveller. */
export function appliesAutomatically(result: WeatherTripResult): boolean {
  return result.source === "cached_forecast" && !result.cache?.stale;
}

/** Identifies one suggestion, so an acceptance does not carry over to another route or source. */
export function suggestionId(routeKey: string, result: WeatherTripResult): string {
  return `${routeKey}|${result.source}|${result.source === "cached_forecast" ? result.cache?.fetchedAtMs ?? "" : ""}`;
}

export function suggestedValues(result: WeatherTripResult): WeatherValues {
  const text = (key: WeatherKey) => {
    const value = result.weather[recordFields[key]];
    return value === null ? "" : String(value);
  };
  return { temperature: text("temperature"), gust: text("gust"), rain: text("rain") };
}

export type FieldOrigin = "manual" | "forecast" | "stale" | "climatology" | "none";

/** The weather that goes into the trip record, with the origin of each field. */
export function effectiveWeather(
  manual: WeatherValues, result: WeatherTripResult | null, accepted: boolean,
): { values: WeatherValues; origins: Record<WeatherKey, FieldOrigin> } {
  const auto = result && (appliesAutomatically(result) || accepted) ? suggestedValues(result) : null;
  const autoOrigin: FieldOrigin = !result ? "none" : result.source === "climatology" ? "climatology"
    : result.cache?.stale ? "stale" : "forecast";
  const values: WeatherValues = { temperature: "", gust: "", rain: "" };
  const origins: Record<WeatherKey, FieldOrigin> = { temperature: "none", gust: "none", rain: "none" };
  for (const key of weatherKeys) {
    if (manual[key].trim() !== "") {
      values[key] = manual[key];
      origins[key] = "manual";
    } else if (auto && auto[key] !== "") {
      values[key] = auto[key];
      origins[key] = autoOrigin;
    }
  }
  return { values, origins };
}

export interface WeatherState {
  result: WeatherTripResult | null;
  routeKey: string;
}

/** Offline: the saved forecast for this route, else the climatology. */
export function readTripWeather(storage: KeyValue, routeKey: string, plan: WeatherTripPlan): WeatherTripResult {
  return weatherForTrip(plan, cachedForecast(storage, routeKey));
}

/** Online refresh. Throws on a network or format error; the saved forecast stays untouched then. */
export async function refreshTripWeather(
  storage: KeyValue, routeKey: string, plan: WeatherTripPlan, fetcher: WeatherFetch, now: () => number = Date.now,
): Promise<WeatherTripResult> {
  const cache = await fetchForecast(plan, { fetch: fetcher, now });
  const result = weatherForTrip({ ...plan, nowMs: Math.round(now()) }, cache);
  if (result.source === "cached_forecast") saveForecast(storage, routeKey, cache);
  return result;
}
