import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import fc from 'fast-check';
import { climatologyAtSample, decodeForecastCache, fetchForecast, forecastCacheAge, FORECAST_MAX_AGE_MS,
  MANGYSTAU_CLIMATOLOGY, sampleWeatherRoute, weatherForTrip } from '../src/index.ts';
import type { ForecastHour, WeatherForecastCache, WeatherTripPlan } from '../src/index.ts';
import { HOUR_MS, MAX_ROUTE_SAMPLES } from '../src/route.ts';

const start = Date.parse('2026-11-27T00:00:00Z');
const departure = start + 72 * HOUR_MS;
const plan: WeatherTripPlan = {
  route: [[51, 44]],
  departureAtMs: departure,
  arrivalAtMs: departure,
  nowMs: departure,
};

function fakeCache(hours: readonly ForecastHour[] = Array.from({ length: 120 }, () =>
  ({ temp_c: 18, gust_m_s: 3, precipitation_mm: 0 }))): WeatherForecastCache {
  return {
    kind: 'forecast', version: 1, fetchedAtMs: departure, model: 'ecmwf_ifs025',
    points: [{ coordinates: [51, 44], modelCoordinates: [51, 44], firstHourMs: start, hours }],
  };
}

function apiRow(lon: number, lat: number, temp = 18, gust = 3, fahrenheit = false, kmh = false) {
  return {
    longitude: lon,
    latitude: lat,
    hourly_units: { temperature_2m: fahrenheit ? '°F' : '°C', wind_gusts_10m: kmh ? 'km/h' : 'm/s',
      time: 'unixtime', precipitation: 'mm' },
    hourly: {
      time: Array.from({ length: 120 }, (_, index) => start / 1000 + 3600 * index),
      temperature_2m: Array<number>(120).fill(temp),
      wind_gusts_10m: Array<number>(120).fill(gust),
      precipitation: Array<number>(120).fill(0),
    },
  };
}

test('samples an ordered polyline by distance and includes its exact endpoints', () => {
  const result = sampleWeatherRoute({
    ...plan, route: [[51, 44], [51, 44], [51.15, 44], [51.6, 44]], arrivalAtMs: departure + 2 * HOUR_MS,
  });
  assert.equal(result.length, 3);
  assert.deepEqual(result[0], { coordinates: [51, 44], atMs: departure });
  assert.deepEqual(result[2], { coordinates: [51.6, 44], atMs: departure + 2 * HOUR_MS });
  assert.equal(result[1]?.atMs, departure + HOUR_MS);
  assert.ok(Math.abs(result[1]!.coordinates[0] - 51.3) < 1e-5);
  assert.equal(result[1]?.coordinates[1], 44);
});

test('route interpolation stays on a straight local track with ordered bounded times', () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 6_000 }), fc.integer({ min: 1, max: 72 }),
    (length, duration) => {
      const endpoint = 50 + length / 1000;
      const arrival = departure + duration * HOUR_MS;
      const samples = sampleWeatherRoute({
        ...plan, route: [[50, 44], [endpoint, 44]], arrivalAtMs: arrival,
      });
      assert.ok(samples.length >= 2 && samples.length <= MAX_ROUTE_SAMPLES);
      assert.deepEqual(samples.at(-1), { coordinates: [endpoint, 44], atMs: arrival });
      samples.forEach(({ coordinates: [lon, lat], atMs }, index) => {
        const fraction = index / (samples.length - 1);
        assert.ok(Math.abs(lon - (50 + (endpoint - 50) * fraction)) < 1e-9);
        assert.equal(lat, 44);
        assert.equal(atMs, departure + Math.round(duration * HOUR_MS * fraction));
      });
    },
  ));
});

test('fetches the route and destination in one request and round-trips the cache', async () => {
  const movingPlan = { ...plan, route: [[51, 44], [51.6, 44]] as const, arrivalAtMs: departure + 2 * HOUR_MS };
  const cache = await fetchForecast(movingPlan, {
    now: () => departure,
    fetch: async (url, { signal }) => {
      const request = new URL(url);
      assert.equal(request.origin, 'https://api.open-meteo.com');
      assert.equal(request.pathname, '/v1/forecast');
      assert.equal(request.searchParams.get('past_days'), '3');
      assert.equal(request.searchParams.get('models'), 'ecmwf_ifs025');
      assert.equal(request.searchParams.get('timeformat'), 'unixtime');
      assert.equal(request.searchParams.get('wind_speed_unit'), 'ms');
      assert.equal(request.searchParams.get('latitude'), '44,44,44');
      assert.equal(request.searchParams.get('longitude'), '51,51.3,51.6');
      assert.equal(signal.aborted, false);
      return { ok: true, status: 200, json: async () => [
        apiRow(51, 44), { ...apiRow(51.25, 44, 20, 16), location_id: 1 },
        { ...apiRow(51.5, 44, 40, 7), location_id: 2 },
      ] };
    },
  });
  assert.deepEqual(decodeForecastCache(JSON.stringify(cache)), cache);
  assert.equal(decodeForecastCache('bad JSON'), null);
  assert.equal(decodeForecastCache(JSON.stringify({ ...cache, version: 0 })), null);
  const result = weatherForTrip(movingPlan, cache);
  assert.deepEqual(result.weather, { temp_c: 40, gust_m_s: 16, rain_72h_mm: 0 });
  assert.equal(result.source, 'cached_forecast');
  assert.equal(result.provenance.temp_c.confidence, 'medium');
});

test('normalizes Fahrenheit and km/h to the ТЗ units', async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: -60, max: 60 }), fc.integer({ min: 0, max: 100 }),
    async (celsius, metresPerSecond) => {
      const cache = await fetchForecast(plan, {
        now: () => departure,
        fetch: async () => ({
          ok: true, status: 200,
          json: async () => apiRow(51, 44, celsius * 9 / 5 + 32, metresPerSecond * 3.6, true, true),
        }),
      });
      const { weather } = weatherForTrip(plan, cache);
      assert.ok(Math.abs(weather.temp_c! - celsius) < 1e-12);
      assert.ok(Math.abs(weather.gust_m_s! - metresPerSecond) < 1e-12);
    },
  ));
});

test('uses the 72 complete precipitation hours ending at the visit and preserves exactly 5 mm', () => {
  const hours = Array.from({ length: 120 }, (_, index) => ({
    temp_c: index, gust_m_s: index * 2,
    precipitation_mm: index === 0 || index === 73 ? 100 : index >= 1 && index <= 50 ? 0.1 : 0,
  }));
  const halfHour = departure + HOUR_MS / 2;
  const result = weatherForTrip({ ...plan, departureAtMs: halfHour, arrivalAtMs: halfHour }, fakeCache(hours));
  assert.deepEqual(result.weather, { temp_c: 72.5, gust_m_s: 146, rain_72h_mm: 5 });
});

test('keeps precipitation unknown when any of the 72 buckets is missing', () => {
  const hours = Array.from({ length: 120 }, (_, index) => ({
    temp_c: 20, gust_m_s: 7, precipitation_mm: index === 71 ? null : 0,
  }));
  const result = weatherForTrip(plan, fakeCache(hours));
  assert.deepEqual(result.weather, { temp_c: 20, gust_m_s: 7, rain_72h_mm: null });
  assert.deepEqual(result.warnings, ['forecast_incomplete']);
  assert.deepEqual(result.provenance.rain_72h_mm, { status: 'unknown', source: null, method: null, confidence: null });
});

test('cache age is stale at the cutoff and whenever the device clock is behind', () => {
  const cache = fakeCache();
  fc.assert(fc.property(fc.integer({ min: -FORECAST_MAX_AGE_MS, max: FORECAST_MAX_AGE_MS * 2 }), offset => {
    const info = forecastCacheAge(cache, departure + offset);
    assert.equal(info.ageMs, offset < 0 ? null : offset);
    assert.equal(info.stale, offset < 0 || offset >= FORECAST_MAX_AGE_MS);
  }), { examples: [[-1], [0], [FORECAST_MAX_AGE_MS - 1], [FORECAST_MAX_AGE_MS]] });
  const stale = weatherForTrip({ ...plan, nowMs: departure + FORECAST_MAX_AGE_MS }, cache);
  assert.equal(stale.source, 'cached_forecast');
  assert.equal(stale.cache?.stale, true);
  assert.deepEqual(stale.warnings, ['stale_forecast']);
  assert.equal(stale.provenance.temp_c.confidence, 'low');
});

test('uses local monthly normals when the cache does not cover the route or dates', () => {
  const otherRoute = weatherForTrip({ ...plan, route: [[52, 44]] }, fakeCache());
  const outside = weatherForTrip({ ...plan, route: [[60, 44]] }, fakeCache());
  const nextYear = Date.parse('2027-01-01T00:00:00Z');
  const future = weatherForTrip({ ...plan, departureAtMs: nextYear, arrivalAtMs: nextYear }, fakeCache());
  for (const result of [otherRoute, future]) {
    assert.equal(result.source, 'climatology');
    assert.deepEqual(result.climatologyPeriod, { startYear: 1991, endYear: 2020 });
    assert.equal(result.provenance.temp_c.confidence, 'low');
    assert.deepEqual(result.warnings, ['forecast_not_applicable', 'climatology_only']);
  }
  const noCache = weatherForTrip(plan);
  assert.equal(noCache.source, 'climatology');
  assert.equal(noCache.cache, null);
  assert.deepEqual(noCache.warnings, ['climatology_only']);
  assert.equal(outside.source, 'unavailable');
  assert.deepEqual(outside.weather, { temp_c: null, gust_m_s: null, rain_72h_mm: null });
  assert.deepEqual(outside.warnings, ['forecast_not_applicable', 'climatology_outside_grid']);
});

test('climatology uses UTC+05 month boundaries and bilinearly interpolates a cell', () => {
  const jan = Date.parse('2026-12-31T19:00:00Z');
  const { longitudes, latitudes, points } = MANGYSTAU_CLIMATOLOGY;
  const [west, east] = longitudes;
  const [south, north] = latitudes;
  const southwest = (atMs: number) => climatologyAtSample(MANGYSTAU_CLIMATOLOGY, {
    coordinates: [west!, south!], atMs,
  });
  assert.deepEqual(southwest(jan), points[0]!.months[0]);
  assert.deepEqual(southwest(jan - 1), points[0]!.months[11]);
  const centre = climatologyAtSample(MANGYSTAU_CLIMATOLOGY, {
    coordinates: [(west! + east!) / 2, (south! + north!) / 2], atMs: jan,
  });
  const cornerMeans = [0, 1, longitudes.length, longitudes.length + 1]
    .map(index => points[index]!.months[0]!.mean_daily_max_c);
  assert.ok(Math.abs(centre!.mean_daily_max_c - cornerMeans.reduce((sum, value) => sum + value, 0) / 4) < 1e-10);
});

test('bundled dataset is complete, within budget and matches its manifest', async () => {
  const manifest = JSON.parse(await readFile(new URL('../../../data/manifests/weather.json', import.meta.url), 'utf8'));
  const file = await readFile(new URL(`../../../${manifest.dataset}`, import.meta.url));
  assert.ok(file.length <= 300_000);
  assert.equal(createHash('sha256').update(file).digest('hex'), manifest.sha256);
  const { points, latitudes, longitudes } = MANGYSTAU_CLIMATOLOGY;
  assert.equal(points.length, latitudes.length * longitudes.length);
  assert.equal(points.length, manifest.archive.inputs.length);
  for (const point of points) {
    assert.equal(point.months.length, 12);
    for (const month of point.months) {
      assert.ok(Object.values(month).every(Number.isFinite));
      assert.ok(month.mean_daily_min_c <= month.mean_daily_max_c);
      assert.ok(month.rain_72h_p90_mm >= 0 && month.gust_daily_max_p90_m_s >= 0);
      assert.ok(month.wet_days_per_month >= 0 && month.wet_days_per_month <= 31);
    }
  }
});

test('fails on HTTP and malformed responses without returning a cache', async () => {
  await assert.rejects(fetchForecast(plan, {
    now: () => departure,
    fetch: async () => ({ ok: false, status: 429, json: async () => ({}) }),
  }), /HTTP 429/);
  const malformed = apiRow(51, 44);
  malformed.hourly.time[8] = malformed.hourly.time[7]!;
  await assert.rejects(fetchForecast(plan, {
    now: () => departure,
    fetch: async () => ({ ok: true, status: 200, json: async () => malformed }),
  }), /Invalid Open-Meteo hourly data/);
});

test('aborts an unresponsive fetch and a stalled JSON body', async () => {
  for (const hangOnBody of [false, true]) {
    let signal: AbortSignal | undefined;
    await assert.rejects(fetchForecast(plan, {
      now: () => departure, timeoutMs: 10,
      fetch: async (_url, init) => {
        signal = init.signal;
        if (hangOnBody) return { ok: true, status: 200, json: () => new Promise(() => {}) };
        return new Promise(() => {});
      },
    }), /timed out/);
    assert.equal(signal?.aborted, true);
  }
});

test('legs keep their own times: a stop between legs is not spread over the drive, and each day gets its weather', () => {
  // 1 h to B, a 3 h stop, 1 h to C. Without legs the middle of the route would be dated during the stop.
  const legs = [
    { day: 1, route: [[51, 44], [51.3, 44]] as const, departureAtMs: departure, arrivalAtMs: departure + HOUR_MS },
    { day: 1, route: [[51.3, 44], [51.6, 44]] as const, departureAtMs: departure + 4 * HOUR_MS, arrivalAtMs: departure + 5 * HOUR_MS },
    { day: 2, route: [[51.6, 44], [51.9, 44]] as const, departureAtMs: departure + 24 * HOUR_MS, arrivalAtMs: departure + 25 * HOUR_MS },
  ];
  const tripPlan: WeatherTripPlan = {
    route: [[51, 44], [51.3, 44], [51.6, 44], [51.9, 44]], departureAtMs: departure, arrivalAtMs: departure + 25 * HOUR_MS,
    nowMs: departure, legs,
  };
  const samples = sampleWeatherRoute(tripPlan);
  assert.ok(samples.length <= MAX_ROUTE_SAMPLES);
  assert.ok(samples.every(sample => sample.day === 1 || sample.day === 2));
  // No sample is dated inside the stop (between B's arrival and departure) or in the night.
  assert.ok(samples.every(({ atMs }) => !(atMs > departure + HOUR_MS && atMs < departure + 4 * HOUR_MS)));
  assert.ok(samples.every(({ atMs }) => !(atMs > departure + 5 * HOUR_MS && atMs < departure + 24 * HOUR_MS)));
  assert.deepEqual(samples.filter(sample => sample.day === 2).map(sample => sample.atMs).sort((a, b) => a - b).at(0), departure + 24 * HOUR_MS);

  // Day 2 is hotter: the trip value is the worst one, and each day keeps its own.
  const hours = Array.from({ length: 240 }, (_, index) =>
    ({ temp_c: start + index * HOUR_MS >= departure + 20 * HOUR_MS ? 30 : 10, gust_m_s: 3, precipitation_mm: 0 }));
  const keys = [...new Map(samples.map(sample => [sample.coordinates.join(','), sample.coordinates])).values()];
  const cache: WeatherForecastCache = {
    kind: 'forecast', version: 1, fetchedAtMs: departure, model: 'ecmwf_ifs025',
    points: keys.map(coordinates => ({ coordinates, modelCoordinates: coordinates, firstHourMs: start, hours })),
  };
  const result = weatherForTrip(tripPlan, cache);
  assert.equal(result.source, 'cached_forecast');
  assert.equal(result.weather.temp_c, 30);
  assert.deepEqual(result.days?.map(day => [day.day, day.weather.temp_c]), [[1, 10], [2, 30]]);
});

test('points passed after the forecast horizon take the climatology instead of leaving the field empty', () => {
  const late = start + 119 * HOUR_MS; // the fake forecast's last hour
  const tripPlan: WeatherTripPlan = {
    route: [[51, 44], [51.3, 44]], departureAtMs: late - HOUR_MS, arrivalAtMs: late + 3 * HOUR_MS, nowMs: departure,
  };
  const keys = [...new Map(sampleWeatherRoute(tripPlan).map(sample => [sample.coordinates.join(','), sample.coordinates])).values()];
  const cache: WeatherForecastCache = {
    ...fakeCache(), points: keys.map(coordinates => ({ ...fakeCache().points[0]!, coordinates, modelCoordinates: coordinates })),
  };
  const result = weatherForTrip(tripPlan, cache);
  assert.equal(result.source, 'cached_forecast');
  assert.ok(result.warnings.includes('climatology_fill'));
  assert.ok(!result.warnings.includes('forecast_incomplete'));
  assert.ok(Object.values(result.weather).every(value => value !== null));
  assert.equal(result.provenance.temp_c.confidence, 'low');
  assert.match(String(result.provenance.temp_c.source), /ERA5|Copernicus|climat/iu);
  assert.deepEqual(result.climatologyPeriod, { startYear: 1991, endYear: 2020 });
});
