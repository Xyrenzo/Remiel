import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ASSESS_KEY_ORDER, FACTOR_CODES } from '@remiel/contracts';
import fc from 'fast-check';
import { fromRoadGraph } from '../graph/road.ts';
import { summarize } from '../i18n/index.ts';
import { parseMitigationsCsv } from '../mitigations/index.ts';
import { buildEvaluation } from '../model/index.ts';
import { parseGraph, parseTrip } from '../parse/index.ts';
import { assess, assessRecord, missingPolicyFromConfig } from './index.ts';
import { at, edge, MINUTE, NKM, sunrise, sunset, t001, t001Raw, trip, weather } from './fixtures.ts';
import type { TripSpec } from './fixtures.ts';
import type { FactorCode, Truth } from './types.ts';

const repository = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
const catalogue = parseMitigationsCsv(repository('data/mitigations.csv'));
const locations = (spec: TripSpec) =>
  assess(trip(spec)).factors.map(({ code, segment, day }) => [code, segment, day]);

test('AT-01: T-001 gives the ТЗ §5.1 record: fuel evidence, measure and summaries', () => {
  const record = assessRecord(t001(), { catalogue });
  assert.deepEqual(Object.keys(record), [...ASSESS_KEY_ORDER]);
  assert.equal(record.risk, 'red');
  assert.deepEqual(record.factors, [{ code: 'fuel_gap', segment: 'A-C', day: 1,
    evidence: { distance_km: 90, available_range_km: 100 } }]);
  assert.deepEqual(record.mitigations, [{ code: 'fuel_at_start' }]);
  assert.deepEqual(record.segments.map(({ id, distance_km, drive_min }) => ({ id, distance_km, drive_min })),
    [{ id: 'A-C', distance_km: 90, drive_min: 120 }]);
  assert.equal(record.summary_ru,
    'На старте доступно 100 км хода. До конца маршрута 90 км без заправки. Пополните запас топлива до выезда.');
  assert.equal(record.summary_kk, 'Жолға шыққанда 100 км жүріс қоры бар. Маршрут соңына дейін жанармай ' +
    'құйылмайтын 90 км. Жолға шығар алдында жанармай қорын толықтырыңыз.');
  assert.equal(record.summary_en,
    'The 90 km route exceeds 80% of the available 100 km range. Refuel before departure.');
  assert.deepEqual(record.missing_fields, []);
  assert.equal(record.calc_ref, 'calc:T-001#route');
});

test('AT-02: exactly 80% of the starting range is green', () => {
  assert.equal(assess(t001(0.5625)).level, 'green');
  assert.equal(assess(t001(0.562499999)).level, 'red');
});

test('both regular fuel summaries name the same 80% threshold in all three languages', () => {
  const start = t001();
  const enRoute = trip({ intervals: [{ nkm: 175 * NKM, atStart: false }] });
  for (const input of [start, enRoute]) {
    const summaries = summarize(input, assess(input), []);
    for (const text of Object.values(summaries)) {
      assert.match(text, /80%/);
      assert.match(text, input === start ? /90.*100/ : /175.*200/);
    }
  }
});

test('compact Grade4 data discloses inferred surface and unknown requirements without changing risk rules', () => {
  const unknown = { status: 'unknown', source: 'OpenStreetMap' };
  const inferred = { status: 'inferred', source: 'OpenStreetMap', confidence: 'low' };
  const edges = [{
    id: 'track', from: 'A', to: 'C', length_km: 10, surface: 'dirt', tracktype: 'grade4',
    offroad: false, requires_4wd: false, sor: false, restricted: false, no_coverage: false, open_terrain: false,
  }];
  const graph = parseGraph({
    edges: [
      { ...edges[0]!, provenance_ref: 0 },
      { ...edges[0]!, id: 'uncovered', length_km: 11, no_coverage: true, provenance_ref: 0 },
    ],
    provenance_profiles: [{
      surface: { ...inferred, method: 'OSM tracktype=grade4' }, no_coverage: inferred,
      requires_4wd: unknown, sor: unknown, restricted: unknown,
    }],
  });
  const parsed = parseTrip({ ...t001Raw(), vehicle: { drive: '2WD', full_range_km: 200, fuel_fraction: 1 } }, 'track');
  const baseline = assess(buildEvaluation(parsed, parseGraph({ edges })));
  const record = assessRecord(buildEvaluation(parsed, graph), { catalogue });
  assert.equal(record.risk, baseline.level);
  assert.deepEqual(record.factors, baseline.factors);
  assert.match(record.summary_en, /road surfaces are inferred/);
  assert.match(record.summary_en, /Coverage|coverage.*estimated/);
  assert.match(record.summary_en, /Four-wheel-drive requirements are unknown/);
  assert.match(record.summary_en, /Salt-flat presence is unknown/);
  assert.match(record.summary_en, /Access restrictions are unknown/);
  assert.doesNotMatch(record.summary_en, /is required|suitable/);
  const csr = fromRoadGraph(graph);
  assert.equal(csr.edges[0]?.requires_4wd, null);
  assert.equal(csr.edges[0]?.sor, null);
  assert.equal(csr.edges[0]?.restricted, null);
  assert.deepEqual(csr.geoOf(0)?.surface, {
    value: 'dirt', status: 'inferred', confidence: 0.3, source: 'OpenStreetMap', method: 'OSM tracktype=grade4',
  });
  assert.equal(csr.geoOf(0)?.no_coverage?.value, false);
  assert.equal(csr.geoOf(1)?.no_coverage?.value, true);
});

test('mapped hazards qualify inferred coverage, salt flats and permits, and a sourced 4WD requirement stays explicit', () => {
  const inferred = { status: 'inferred', source: 'OpenStreetMap' };
  const parsed = parseTrip({
    ...t001Raw(), vehicle: { drive: '2WD', full_range_km: 300, fuel_fraction: 1 },
    weather: { ...weather, rain_72h_mm: 6 },
  }, 'track');
  for (const driveStatus of ['observed', 'inferred', 'unknown']) {
    const graph = parseGraph({ edges: [{
      id: 'track', from: 'A', to: 'C', length_km: 110, surface: 'gravel',
      requires_4wd: true, sor: true, restricted: true, no_coverage: true, offroad: true, open_terrain: false,
      provenance_ref: 0,
    }], provenance_profiles: [{
      no_coverage: inferred, surface: inferred, sor: inferred, restricted: inferred,
      requires_4wd: { status: driveStatus, source: 'OpenStreetMap', method: 'OSM 4wd_only=yes' },
    }] });
    const record = assessRecord(buildEvaluation(parsed, graph), { catalogue });
    assert.equal(record.risk, 'red');
    const evidence = (code: FactorCode) => record.factors.find(factor => factor.code === code)?.evidence;
    assert.equal(evidence('no_coverage_long')?.no_coverage_status, 'inferred');
    assert.equal(evidence('single_vehicle_offroad')?.surface_status, 'inferred');
    assert.equal(evidence('sor_wet')?.sor_status, 'inferred');
    assert.equal(evidence('permit_required')?.restricted_status, 'inferred');
    assert.equal(evidence('vehicle_mismatch')?.requires_4wd_source, 'OpenStreetMap');
    assert.match(record.summary_en, /possible coverage gap/);
    assert.match(record.summary_en, /possible salt flat/);
    assert.match(record.summary_en, /access may be restricted/);
    assert.match(record.summary_en, driveStatus === 'observed'
      ? /four-wheel drive is required/ : /four-wheel drive may be required/);
  }
});

test('AT-03 and AT-04: only rain strictly beyond 5 mm on sor triggers red', () => {
  for (const [rain, expected] of [[5, 'green'], [6, 'red']] as const) {
    const result = assess(trip({ edges: [edge({ flags: { sor: true }, weather: { ...weather, rain_72h_mm: rain } })] }));
    assert.equal(result.level, expected);
    if (rain > 5) {
      assert.deepEqual(result.factors,
        [{ code: 'sor_wet', segment: 'S', day: 1, evidence: { segment: 'A-C', rain_72h_mm: 6 } }]);
    }
  }
});

test('AT-05 and AT-06: after midnight is night, exact sunset and sunrise are excluded', () => {
  const overnight = 630 * MINUTE; // 00:30 the next day
  const result = assess(trip({ arrivals: [{ at: overnight }] }));
  assert.equal(result.level, 'yellow');
  assert.deepEqual(result.factors, [{
    code: 'after_sunset', segment: 'C', day: 1,
    evidence: { arrival_at: at(overnight).iso, sunset_at: at(sunset).iso, next_sunrise_at: at(sunrise).iso },
  }]);
  assert.equal(at(overnight).iso, '2026-11-29T00:30:00+05:00');
  for (const endpoint of [sunset, sunrise]) {
    assert.equal(assess(trip({ arrivals: [{ at: endpoint }] })).level, 'green');
    assert.equal(assess(trip({ arrivals: [{ at: endpoint === sunset ? sunset + 1 : sunrise - 1 }] })).level, 'yellow');
  }
});

test('AT-07: one vehicle on offroad and a long coverage gap are red even at different locations', () => {
  const spec: TripSpec = {
    edges: [edge({ id: 'BC', day: 2, surface: 'offroad', flags: { no_coverage: true } })],
    gaps: [{ id: 'X-Y', day: 1, nkm: 120 * NKM, ns: 480 * MINUTE }],
  };
  assert.equal(assess(trip(spec)).level, 'red');
  assert.deepEqual(locations(spec), [['no_coverage_long', 'X-Y', 1], ['single_vehicle_offroad', 'BC', 2]]);
  assert.equal(assess(trip({ ...spec, vehicles: 2 })).level, 'yellow');
  assert.equal(assess(trip({ ...spec, gaps: [] })).level, 'yellow');
});

test('AT-08 and AT-09: camp at 30 m is green, camp at 29 m is yellow', () => {
  for (const [m, expected] of [[30, 'green'], [29, 'yellow']] as const) {
    const result = assess(trip({ camps: [{ day: 2, m }] }));
    assert.equal(result.level, expected);
    if (m < 30) {
      assert.deepEqual(result.factors,
        [{ code: 'cliff_camp', segment: 'camp', day: 2, evidence: { cliff_distance_m: 29 } }]);
    }
  }
});

test('AT-10: a sacred visit stays green and cites rules only when the KB has them', () => {
  const input = trip({ sacred: [{ node: 'C', place: 'beket-ata' }] });
  const record = assessRecord(input, { catalogue, hasSacredRules: place => place === 'beket-ata' });
  assert.equal(record.risk, 'green');
  assert.deepEqual(record.factors, [{ code: 'sacred_site_rules', segment: 'C', day: 1,
    evidence: { place: 'beket-ata', rules_citation: 'kb:place:beket-ata#rules' } }]);
  assert.deepEqual(record.mitigations, [{ code: 'check_site_rules' }]);
  const without = assessRecord(input, { catalogue });
  assert.deepEqual(without.factors[0]?.evidence, { place: 'beket-ata' });
  assert.match(without.summary_en, /Visitor rules are unavailable/);
});

// AT-11 and AT-12 exercise `safetrip ask` and belong to the assistant stream.

test('AT-13: repeated edge dry on day 1 and wet on day 2; duplicates of one day collapse', () => {
  const wet = edge({ day: 2, flags: { sor: true }, weather: { ...weather, rain_72h_mm: 6 } });
  assert.deepEqual(locations({ edges: [edge({ flags: { sor: true } }), wet, wet], driveNs: [0, 0] }),
    [['sor_wet', 'S', 2]]);
});

test('AT-15 and AT-16: coverage and drive limits are strict and use unrounded values', () => {
  for (const [nkm, ns, expected] of [
    [100 * NKM, 120 * MINUTE, 'FALSE'],
    [100 * NKM + 1, 120 * MINUTE, 'TRUE'],
    [100 * NKM, 120 * MINUTE + 1, 'TRUE'],
  ] as const) {
    assert.equal(assess(trip({ gaps: [{ day: 2, nkm, ns }] })).truth.no_coverage_long, expected);
  }
  const limit = 480 * MINUTE;
  assert.equal(assess(trip({ driveNs: [limit] })).truth.long_drive, 'FALSE');
  assert.equal(assess(trip({ driveNs: [limit + 1] })).truth.long_drive, 'TRUE');
  assert.deepEqual(assess(trip({ driveNs: [0, limit + MINUTE] })).factors,
    [{ code: 'long_drive', segment: 'day-2', day: 2, evidence: { drive_min: 481 } }]);
});

test('AT-17 and AT-18: both wind and heat/water cutoffs are strict', () => {
  const wind = (gust_m_s: number) => assess(trip({
    edges: [edge({ flags: { open_terrain: true }, weather: { ...weather, gust_m_s } })],
  })).truth.wind_dust;
  assert.equal(wind(15), 'FALSE');
  assert.equal(wind(15.1), 'TRUE');
  const heatWater = (temp_c: number, waterL: number) =>
    assess(trip({ edges: [edge({ weather: { ...weather, temp_c } })], waterL })).truth.heat_water;
  assert.equal(heatWater(38, 9), 'FALSE');
  assert.equal(heatWater(39, 10), 'FALSE');
  assert.equal(heatWater(39, 9), 'TRUE');
});

test('every factor is three-valued, and 4WD aliases are case-insensitive', () => {
  const uncertain: Partial<Record<FactorCode, TripSpec>> = {
    fuel_gap: { intervals: [{ nkm: null }] },
    no_coverage_long: { gaps: [{ nkm: NKM, ns: null }] },
    sor_wet: { edges: [edge({ flags: { sor: true }, weather: {} })] },
    after_sunset: { arrivals: [{ at: sunrise, window: null }] },
    heat_water: { edges: [edge({ weather: {} })], waterL: 0 },
    single_vehicle_offroad: { edges: [edge({ flags: { offroad: true, no_coverage: true } })], vehicles: null },
    vehicle_mismatch: { edges: [edge({ flags: { requires_4wd: true } })], drive: 'unknown' },
    long_drive: { driveNs: [null] },
    wind_dust: { edges: [edge({ flags: { open_terrain: true }, weather: {} })] },
    cliff_camp: { camps: [{ m: null }] },
    permit_required: { issues: ['permit_zones'] },
    sacred_site_rules: { issues: ['sacred_points'] },
  };
  for (const code of FACTOR_CODES) {
    assert.equal(assess(trip()).truth[code], 'FALSE', code);
    const result = assess(trip(uncertain[code]));
    assert.equal(result.truth[code], 'UNKNOWN', code);
    assert.deepEqual(result.factors, [], code);
  }
  for (const [drive, expected] of [
    ['4wd', 'FALSE'], ['AwD', 'FALSE'], ['4x4', 'FALSE'], ['FWD', 'TRUE'], ['rwd', 'TRUE'], ['2WD', 'TRUE'],
  ] as const) {
    assert.equal(assess(trip({ edges: [edge({ flags: { requires_4wd: true } })], drive })).truth.vehicle_mismatch,
      expected);
  }
});

test('F-01: collections absent from the input mean none, never unknown', () => {
  const evaluated = t001();
  for (const key of ['parkings', 'fuel_stations', 'permit_zones', 'sacred_points', 'points'] as const) {
    delete evaluated.input[key];
  }
  const result = assess(evaluated);
  assert.equal(result.level, 'red');
  assert.deepEqual(result.missing_fields, []);
  assert.deepEqual(result.uncertainFactors, []);
});

test('ADR-005 literal policy: insufficient_data keeps proven factors; kleene is only a switch', () => {
  const incomplete = { ...t001(), issues: [{ path: 'people', kind: 'missing' as const, message: 'x' }] };
  incomplete.input.people = null;
  const literal = assessRecord(incomplete, { catalogue });
  assert.equal(literal.risk, 'insufficient_data');
  assert.deepEqual(literal.missing_fields, ['people']);
  assert.equal(literal.factors[0]?.code, 'fuel_gap');
  assert.match(literal.summary_ru, /Недостающие данные: people/);
  assert.deepEqual(assess(incomplete).level_bounds, { min: 'red', max: 'red' });
  assert.equal(assess(incomplete, { missingPolicy: 'kleene' }).level, 'red');

  assert.equal(missingPolicyFromConfig(JSON.parse(repository('config/competition.json'))), 'literal');
  assert.equal(missingPolicyFromConfig({}), 'literal');
  assert.equal(missingPolicyFromConfig({ missingPolicy: 'kleene' }), 'kleene');
  assert.throws(() => missingPolicyFromConfig({ missingPolicy: 'green' }), /missingPolicy/);
});

test('an undecidable level without a missing trip field still names what could not be computed', () => {
  const result = assess(trip({ arrivals: [{ at: sunrise, window: null }] }));
  assert.equal(result.level, 'insufficient_data');
  assert.deepEqual(result.level_bounds, { min: 'green', max: 'yellow' });
  assert.deepEqual(result.missing_fields, ['nodes.C.coordinates']);
});

test('permit zones are distinct; a trip-wide temperature is localized once per day', () => {
  const hot = (leg: string, day: number, temp_c: number, temperatureSource: 'trip' | 'segment') =>
    edge({ leg, day, temperatureSource, weather: { ...weather, temp_c } });
  const spec: TripSpec = {
    edges: [hot('A-B', 1, 39, 'trip'), hot('B-C', 1, 39, 'trip'), hot('C-D', 1, 40, 'segment'),
      hot('D-C', 2, 39, 'trip')],
    waterL: 0, driveNs: [0, 0], permits: [{ day: 2 }, { day: 2 }],
  };
  assert.deepEqual(locations(spec), [
    ['heat_water', 'A-B', 1], ['heat_water', 'C-D', 1], ['heat_water', 'D-C', 2], ['permit_required', 'zone', 2],
  ]);
});

test('property: every threshold is exact at the boundary and one 1e-9 step on either side', () => {
  const decimals = (limit: number, delta: number) => Number((limit + delta / NKM).toFixed(9));
  fc.assert(fc.property(fc.constantFrom(-1, 0, 1), fc.integer({ min: 1, max: 1_000 }), (delta, half) => {
    const above: Truth = delta > 0 ? 'TRUE' : 'FALSE';
    const below: Truth = delta < 0 ? 'TRUE' : 'FALSE';
    const { truth } = assess(trip({
      fullRangeKm: 5 * half, fuelFraction: 0.5,
      edges: [edge({ flags: { sor: true, open_terrain: true }, weather: {
        rain_72h_mm: decimals(5, delta), gust_m_s: decimals(15, delta), temp_c: decimals(38, delta),
      } })],
      waterL: 0,
      camps: [{ m: decimals(30, delta) }],
      intervals: [{ nkm: 2 * half * NKM + delta }],
      gaps: [{ nkm: 100 * NKM + delta, ns: 120 * MINUTE + delta }],
      driveNs: [480 * MINUTE + delta],
      arrivals: [{ at: sunset + delta }],
    }));
    for (const code of ['fuel_gap', 'no_coverage_long', 'sor_wet', 'heat_water', 'long_drive', 'wind_dust',
      'after_sunset'] as const) {
      assert.equal(truth[code], above, code);
    }
    assert.equal(truth.cliff_camp, below);
    const water = assess(trip({ edges: [edge({ weather: { ...weather, temp_c: 39 } })],
      waterL: decimals(10, delta) }));
    assert.equal(water.truth.heat_water, below);
  }), { seed: 4004, numRuns: 200 });
});

test('property: the level follows the ТЗ rule and removing data never turns a result green', () => {
  const arbitrary = fc.record({
    sor: fc.boolean(), wd: fc.boolean(), gap: fc.boolean(), offroad: fc.boolean(), sacred: fc.boolean(),
    long: fc.boolean(), lost: fc.constantFrom(null, 'people', 'water_l', 'vehicles'),
  });
  fc.assert(fc.property(arbitrary, ({ sor, wd, gap, offroad, sacred, long, lost }) => {
    const spec: TripSpec = {
      edges: [edge({ flags: { sor, requires_4wd: wd, offroad, no_coverage: offroad },
        weather: { ...weather, rain_72h_mm: 6 } })],
      drive: '2WD',
      gaps: gap ? [{ nkm: 101 * NKM, ns: 60 * MINUTE }] : [],
      sacred: sacred ? [{}] : [],
      driveNs: [long ? 481 * MINUTE : 0],
    };
    const expected = sor || wd || (gap && offroad) ? 'red' : gap || offroad || long ? 'yellow' : 'green';
    assert.equal(assess(trip(spec)).level, expected);
    if (lost) {
      const result = assess(trip({ ...spec, issues: [lost] }));
      assert.equal(result.level, 'insufficient_data');
      assert.ok(result.missing_fields.includes(lost));
    }
  }), { seed: 4005, numRuns: 300 });
});
