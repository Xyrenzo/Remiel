// AT-14 against CORE's real parser: raw trip → parseTrip → findMissingFields.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import type { TripEvaluation } from '../model/index.ts';
import { parseTrip } from '../parse/trip.ts';
import { assess, findMissingFields } from './index.ts';
import { t001Raw, trip } from './fixtures.ts';

/** The parser output without a graph: days have no legs, so weather is checked per day. */
function evaluationOf(raw: unknown): TripEvaluation {
  const parsed = parseTrip(raw, 'T-001');
  return {
    ...trip(), input: parsed.trip, issues: parsed.issues, defaulted: parsed.defaulted,
    days: parsed.trip.days.map((day, index) => ({ ...trip().days[0]!, day: day.day, index, legs: [] })),
  };
}

function change(raw: Record<string, unknown>, path: string, replacement?: unknown): void {
  const keys = path.split(/\.|\[|\]/).filter(Boolean);
  let target = raw;
  for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
  if (replacement === undefined) delete target[keys.at(-1)!];
  else target[keys.at(-1)!] = replacement;
}

/** Every value present in the verbatim T-001 input that the ТЗ does not mark optional. */
const fields = [
  'days[0].nodes', 'days[0].start_at', 'days[0].stops',
  'vehicle.drive', 'vehicle.full_range_km', 'vehicle.fuel_fraction',
  'vehicles', 'people', 'water_l',
  'weather.temp_c', 'weather.gust_m_s', 'weather.rain_72h_mm',
];
const names = (missing: readonly string[], field: string) => {
  const leaf = field.split('.').at(-1)!;
  return missing.some(path => path === field || path.endsWith(leaf));
};

test('F-01: the verbatim ТЗ T-001 input has no missing mandatory value', () => {
  assert.deepEqual(findMissingFields(evaluationOf(t001Raw())), []);
});

test('AT-14: each absent, null or unparseable mandatory value is named and blocks a level', () => {
  for (const field of fields) {
    for (const bad of [undefined, null, 'garbage']) {
      // A node list cannot hold a string, a drive string is validated against the drivetrain list.
      const raw = structuredClone(t001Raw());
      change(raw, field, bad);
      const evaluation = evaluationOf(raw);
      const missing = findMissingFields(evaluation);
      assert.ok(names(missing, field), `${field}=${String(bad)}: ${missing.join()}`);
      assert.equal(assess(evaluation).level, 'insufficient_data', field);
    }
  }
});

test('night_windows is optional and explicit empty lists are values', () => {
  const raw = structuredClone(t001Raw());
  change(raw, 'days[0].night_windows');
  Object.assign(raw, { fuel_stations: [], permit_zones: [], sacred_points: [], parkings: [] });
  assert.deepEqual(findMissingFields(evaluationOf(raw)), []);
});

test('a parking without a cliff distance and an impossible start date are named', () => {
  const raw = structuredClone(t001Raw());
  raw['parkings'] = [{ id: 'p1', node: 'C', coordinates: [51, 43] }];
  change(raw, 'days[0].start_at', '2026-02-30T14:00:00+05:00');
  const missing = findMissingFields(evaluationOf(raw));
  assert.ok(missing.some(path => path.endsWith('parkings[0].cliff_distance_m')), missing.join());
  assert.ok(missing.includes('days[0].start_at'), missing.join());
});

test('property: any set of mandatory omissions prevents a competition level', () => {
  fc.assert(fc.property(fc.subarray(fields, { minLength: 1 }), removed => {
    const raw = structuredClone(t001Raw());
    for (const field of removed) change(raw, field);
    const result = assess(evaluationOf(raw));
    assert.equal(result.level, 'insufficient_data');
    for (const field of removed) assert.ok(names(result.missing_fields, field), field);
  }), { seed: 14004, numRuns: 200 });
});
