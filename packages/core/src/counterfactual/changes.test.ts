import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildEvaluation, known } from '../model/index.ts';
import { parseGraph } from '../parse/graph.ts';
import { parseTrip } from '../parse/trip.ts';
import { assess } from '../risk/assess.ts';
import { at, edge, MINUTE, NKM, sunrise, sunset, t001, t001Raw, trip, weather } from '../risk/fixtures.ts';
import { applyChange, counterfactuals, routeAlternatives } from './index.ts';
import type { TripChange } from './index.ts';

function withDepartureWindows(input: ReturnType<typeof trip>): ReturnType<typeof trip> {
  return {
    ...input,
    days: input.days.map(day => {
      const destination = day.arrivals[0]!;
      return { ...day, arrivals: [{
        ...destination, node: 'A', is_day_start: true, is_day_end: false, is_trip_end: false,
        night_windows: known([
          { node: 'A', sunset: at(sunset - 1440 * MINUTE), next_sunrise: at(sunrise - 1440 * MINUTE), source: 'input' },
          { node: 'A', sunset: at(sunset), next_sunrise: at(sunrise), source: 'input' },
        ]),
      }, ...day.arrivals] };
    }),
  };
}

test('fuel change is the smallest representable fraction and re-evaluates the trip', () => {
  const result = counterfactuals({ baseline: t001(), evaluateTrip: change => t001(change.fuelFraction) });
  assert.equal(result.options.length, 1);
  assert.deepEqual(result.options[0]?.change, { fuelFraction: 0.5625 });
  assert.equal(result.options[0]?.assessment.level, 'green');
  assert.equal(assess(t001(0.562499999)).level, 'red');
  assert.equal(result.verifiedChanges[0]?.value, 0.5625);
});

test('departure uses the first whole minute that clears the exact threshold', () => {
  const rebuild = (change: Readonly<TripChange> = {}) => withDepartureWindows(trip({
    arrivals: [{ at: sunset + MINUTE + 1 - (change.departEarlierMinutes ?? 0) * MINUTE }],
  }));
  const result = counterfactuals({ baseline: rebuild(), evaluateTrip: rebuild });
  assert.equal(assess(rebuild({ departEarlierMinutes: 1 })).level, 'yellow');
  assert.deepEqual(result.options[0]?.change, { departEarlierMinutes: 2 });
  assert.equal(result.options[0]?.assessment.level, 'green');
});

test('two yellow factors can require a combined minimal departure and water change', () => {
  const rebuild = (change: Readonly<TripChange> = {}) => withDepartureWindows(trip({
    days: 2,
    waterL: change.waterLiters ?? 17.5,
    edges: [edge({ weather: { ...weather, temp_c: 39 } })],
    arrivals: [{ at: sunset + 2 * MINUTE - (change.departEarlierMinutes ?? 0) * MINUTE }],
  }));
  const result = counterfactuals({ baseline: rebuild(), evaluateTrip: rebuild });
  assert.equal(assess(rebuild({ departEarlierMinutes: 2 })).level, 'yellow');
  assert.equal(assess(rebuild({ waterLiters: 20 })).level, 'yellow');
  assert.deepEqual(result.options.map(option => [option.change, option.assessment.level]),
    [[{ departEarlierMinutes: 2, waterLiters: 20 }, 'green']]);
  assert.deepEqual(result.verifiedChanges.map(({ parameter, value }) => [parameter, value]),
    [['minutes', 2], ['liters', 2.5]]);
});

test('departure advice stays within confirmed same-date daylight on every day', () => {
  const graph = parseGraph({ edges: [
    { id: 'a', from: 'A', to: 'B', length_km: 30, surface: 'asphalt' },
    { id: 'a2', from: 'B', to: 'C', length_km: 30, surface: 'asphalt' },
    { id: 'b', from: 'D', to: 'E', length_km: 10, surface: 'asphalt' },
  ] });
  const windows = (node: string, date: number) => [
    { node, sunset_at: `2026-11-${date - 1}T17:00:00+05:00`, next_sunrise_at: `2026-11-${date}T08:00:00+05:00` },
    { node, sunset_at: `2026-11-${date}T17:00:00+05:00`, next_sunrise_at: `2026-11-${date + 1}T08:00:00+05:00` },
  ];
  const verify = (stop: number, secondDay?: string, startsKnown = true) => {
    const days = [{
      day: 1, nodes: ['A', 'C'], start_at: '2026-11-28T14:00:00+05:00',
      stops: [{ node: 'B', dwell_min: stop }],
      night_windows: [...windows('C', 28), ...(startsKnown ? windows('A', 28) : [])],
    }];
    if (secondDay) days.push({
      day: 2, nodes: ['D', 'E'], start_at: secondDay, stops: [],
      night_windows: [...windows('D', 29), ...windows('E', 29)],
    });
    const parsed = parseTrip({ ...t001Raw(), days }, 'T-001');
    const evaluateTrip = (change: Readonly<TripChange> = {}) =>
      buildEvaluation({ ...parsed, trip: applyChange(parsed.trip, change) }, graph);
    const baseline = evaluateTrip();
    assert.ok(assess(baseline).factors.some(factor => factor.code === 'after_sunset'));
    return counterfactuals({ baseline, evaluateTrip });
  };
  assert.equal(verify(480).options[0]?.change.departEarlierMinutes, 360);
  for (const result of [verify(481), verify(1019), verify(121, '2026-11-29T08:00:00+05:00'), verify(121, undefined, false)]) {
    assert.deepEqual(result, { options: [], verifiedChanges: [] });
  }
});

test('the second vehicle lowers red to yellow while keeping the long coverage evidence', () => {
  const rebuild = (change: Readonly<TripChange> = {}) => trip({
    vehicles: change.vehicles ?? 1,
    edges: [edge({ surface: 'offroad', flags: { no_coverage: true } })],
    gaps: [{ nkm: 105 * NKM, ns: 420 * MINUTE }],
  });
  const result = counterfactuals({ baseline: rebuild(), evaluateTrip: rebuild });
  assert.deepEqual(result.options[0]?.change, { vehicles: 2 });
  assert.equal(result.options[0]?.assessment.level, 'yellow');
  assert.deepEqual(result.options[0]?.assessment.factors.map(factor => factor.code), ['no_coverage_long']);
});

test('route alternatives are rebuilt and rejected for new red hazards or missing values', () => {
  const baseline = trip({ edges: [edge({ flags: { sor: true }, weather: { ...weather, rain_72h_mm: 6 } })] });
  const evaluated: string[] = [];
  const result = counterfactuals({
    baseline,
    routes: [
      { id: 'safest', mode: 'Safest' }, { id: 'incomplete', mode: 'Alternative' }, { id: 'dry', mode: 'Alternative' },
    ],
    evaluateTrip({ route }) {
      assert.ok(route);
      evaluated.push(route.id);
      if (route.id === 'safest') return trip({ edges: [edge({ flags: { requires_4wd: true } })], drive: '2WD' });
      if (route.id === 'incomplete') return trip({ issues: ['people'] });
      return trip({ edges: [edge()] });
    },
  });
  assert.deepEqual(evaluated, ['safest', 'incomplete', 'dry']);
  assert.deepEqual(result.options[0]?.change, { route: { id: 'dry', mode: 'Alternative' } });
  assert.equal(result.options[0]?.assessment.level, 'green');
});

test('GRAPH routing proposes a Safest path that avoids the wet sor and a second shortest path', () => {
  const line = (id: string, from: string, to: string, length_km: number, extra: object = {}) =>
    ({ type: 'Feature', geometry: null, properties: { id, from, to, length_km, surface: 'asphalt', ...extra } });
  const graph = parseGraph({ type: 'FeatureCollection', features: [
    line('wet', 'A', 'C', 10, { sor: true }), line('d1', 'A', 'B', 8), line('d2', 'B', 'C', 8),
  ] });
  const baseline = trip({ edges: [edge({ id: 'wet', flags: { sor: true }, weather: { ...weather, rain_72h_mm: 6 } })] });
  const routes = routeAlternatives(graph, baseline);
  assert.deepEqual(routes.map(route => route.id), ['safest', 'alternative-2', 'alternative-3']);
  const ids = (index: number) => {
    const path = routes[index]!.router!.lexShortest(graph, 'A', 'C');
    return path.ok ? path.edges.map(i => graph.edges[i]!.id) : path.reason;
  };
  assert.deepEqual(ids(0), ['d1', 'd2']);
  assert.deepEqual(ids(1), ['d1', 'd2']);
  assert.deepEqual(routes[0]!.router!.lexShortest(graph, 'A', 'Z'), { ok: false, reason: 'unknown_node', node: 'Z' });
});

test('applyChange shifts every start and replaces only the changed inputs', () => {
  const { trip: input } = parseTrip(t001Raw(), 'T-001');
  const changed = applyChange(input, { departEarlierMinutes: 75, fuelFraction: 0.5625, waterLiters: 20, vehicles: 2 });
  assert.equal(changed.days[0]?.start_at, '2026-11-28T12:45:00+05:00');
  assert.deepEqual([changed.vehicle?.fuel_fraction, changed.water_l, changed.vehicles], ['0.5625', '20', 2]);
  assert.equal(input.days[0]?.start_at, '2026-11-28T14:00:00+05:00');
  assert.equal(input.vehicles, 1);
});
