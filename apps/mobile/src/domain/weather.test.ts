import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appliesAutomatically, cachedForecast, effectiveWeather, forecastNeedsRefresh, readTripWeather,
  refreshTripWeather, suggestedValues, suggestionId, weatherPlan,
} from "./weather.ts";

const departure = Date.parse("2026-12-01T08:00:00+05:00");
const preview = {
  geometry: [[51.17, 43.65], [52.4, 43.3], [53.9, 43.6]] as [number, number][],
  departureAt: "2026-12-01T08:00:00+05:00", arrivalAt: "2026-12-01T14:00:00+05:00",
};
const nothing = { temperature: "", gust: "", rain: "" };

function memory() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

/** An Open-Meteo-shaped answer for every requested point: 10 days of constant weather. */
function openMeteo(url: string) {
  const query = new URL(url).searchParams;
  const latitudes = query.get("latitude")!.split(",").map(Number);
  const longitudes = query.get("longitude")!.split(",").map(Number);
  const first = (departure - 4 * 86_400_000 - (departure % 3_600_000)) / 1000;
  const time = Array.from({ length: 240 }, (_, hour) => first + hour * 3600);
  const rows = latitudes.map((latitude, index) => ({
    latitude, longitude: longitudes[index], ...(index ? { location_id: index } : {}),
    hourly_units: { time: "unixtime", temperature_2m: "°C", wind_gusts_10m: "m/s", precipitation: "mm" },
    hourly: { time, temperature_2m: time.map(() => 7.25), wind_gusts_10m: time.map(() => 12.04), precipitation: time.map(() => 0) },
  }));
  return { ok: true, status: 200, json: async () => rows.length === 1 ? rows[0] : rows };
}

test("without a saved forecast the climatology is only a suggestion until accepted", () => {
  const plan = weatherPlan(preview, departure - 3_600_000)!;
  const result = readTripWeather(memory(), "a-b", plan);
  assert.equal(result.source, "climatology");
  assert.equal(appliesAutomatically(result), false);
  assert.deepEqual(effectiveWeather(nothing, result, false).values, nothing);
  const accepted = effectiveWeather(nothing, result, true);
  assert.equal(accepted.values.temperature, suggestedValues(result).temperature);
  assert.equal(accepted.origins.gust, "climatology");
});

test("a fresh forecast fills empty fields, typed values win, and it is cached for offline use", async () => {
  const storage = memory();
  const now = departure - 3_600_000;
  const plan = weatherPlan(preview, now)!;
  const result = await refreshTripWeather(storage, "a-b", plan, async url => openMeteo(url), () => now);
  assert.equal(result.source, "cached_forecast");
  assert.ok(cachedForecast(storage, "a-b"));
  assert.equal(forecastNeedsRefresh(result), false);
  const filled = effectiveWeather({ ...nothing, gust: "20" }, result, false);
  assert.deepEqual(filled.values, { temperature: "7.25", gust: "20", rain: "0" });
  assert.equal(effectiveWeather(nothing, result, false).values.gust, "12.04");
  assert.deepEqual(filled.origins, { temperature: "forecast", gust: "manual", rain: "forecast" });
});

test("an old forecast turns stale: shown with its age, applied only after acceptance", async () => {
  const storage = memory();
  const now = departure - 10 * 3_600_000;
  await refreshTripWeather(storage, "a-b", weatherPlan(preview, now)!, async url => openMeteo(url), () => now);
  const later = readTripWeather(storage, "a-b", weatherPlan(preview, now + 7 * 3_600_000)!);
  assert.equal(later.cache?.stale, true);
  assert.equal(forecastNeedsRefresh(later), true);
  assert.deepEqual(effectiveWeather(nothing, later, false).values, nothing);
  assert.equal(effectiveWeather(nothing, later, true).origins.temperature, "stale");
  assert.notEqual(suggestionId("a-b", later), suggestionId("a-c", later));
});

test("a failed refresh keeps the saved forecast", async () => {
  const storage = memory();
  const now = departure - 3_600_000;
  const plan = weatherPlan(preview, now)!;
  await refreshTripWeather(storage, "a-b", plan, async url => openMeteo(url), () => now);
  await assert.rejects(refreshTripWeather(storage, "a-b", plan,
    async () => ({ ok: false, status: 503, json: async () => null }), () => now));
  assert.equal(readTripWeather(storage, "a-b", plan).source, "cached_forecast");
});

test("an incomplete route preview gives no weather plan", () => {
  assert.equal(weatherPlan({ ...preview, arrivalAt: "" }, 0), null);
  assert.equal(weatherPlan({ ...preview, geometry: [] }, 0), null);
});
