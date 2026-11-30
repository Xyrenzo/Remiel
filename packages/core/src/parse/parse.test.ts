import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGraph } from './graph.ts';
import { parseTrip } from './trip.ts';

test('tolerant trip reader: synonyms, percent fuel, string numbers', () => {
  const p = parseTrip({
    id: 'X', itinerary: [{ day: 1, points: ['A', 'B'], departure: '2026-11-28T09:00:00+05:00', stops: [] }],
    car: { drivetrain: 'AWD', range_km: '300', fuel_percent: 50 }, cars: 2, persons: 3, water: '15.5',
    forecast: { temperature: 20, gust: 4, rain: 0 },
  }, 'fb');
  assert.equal(p.trip.trip_id, 'X');
  assert.deepEqual(p.trip.days[0]!.nodes, ['A', 'B']);
  assert.equal(p.trip.vehicle?.drive, 'AWD');
  assert.equal(p.trip.vehicles, 2);
  assert.equal(p.trip.people, 3);
  assert.equal(p.trip.water_l, '15.5');
  assert.equal(Number(p.trip.vehicle?.fuel_fraction), 0.5);
});

test('missing mandatory values become issues, not defaults', () => {
  const p = parseTrip({ trip_id: 'Y', days: [{ day: 1, nodes: ['A'], start_at: null }] }, 'fb');
  const paths = p.issues.map((i) => i.path);
  for (const x of ['people', 'vehicles', 'water_l']) assert.ok(paths.includes(x), x);
});

test('non-object trip record → issue $', () => {
  assert.equal(parseTrip(42, 'line-3').trip.trip_id, 'line-3');
});

test('graph: decimal lengths exact, numeric IDs ranked numerically, missing flags → false + warning', () => {
  const g = parseGraph({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { id: 10, from: 'A', to: 'B', length_km: 0.1, surface: 'asphalt' }, geometry: null },
    { type: 'Feature', properties: { id: 9, from: 'A', to: 'B', length_km: 0.2, surface: 'грунт' }, geometry: null },
  ] });
  assert.deepEqual(g.lenNkm, [100_000_000, 200_000_000]);
  assert.equal(g.numericIds, true);
  assert.deepEqual(g.out.get('A'), [1, 0]);
  assert.equal(g.edges[0]!.no_coverage, false);
  assert.ok(g.warnings.some((w) => w.code === 'edge_flag_defaulted'));
});

test('graph: key aliases keep their precedence and rank uses Unicode code points', () => {
  const graph = parseGraph({ edges: [
    { 'Edge-ID': '😀', 'FROM': 'A', 'TO': 'B', 'Length Km': 0.0000000005, surface: 'asphalt', coverage: 'no' },
    { 'Edge-ID': '\uE000', 'FROM': 'A', 'TO': 'B', 'Length Km': 0.0000000006, surface: 'asphalt', coverage: 'yes' },
    { id: 'exact', 'Edge-ID': 'ignored', from: 'C', 'FROM': 'ignored', to: 'D', length_km: null, length_m: 15 },
  ] });
  assert.deepEqual(graph.lenNkm, [1, 1, null]);
  assert.deepEqual(graph.edges.map(edge => [edge.id, edge.from, edge.to, edge.no_coverage]), [
    ['😀', 'A', 'B', true],
    ['\uE000', 'A', 'B', false],
    ['exact', 'C', 'D', false],
  ]);
  assert.deepEqual(graph.out.get('A'), [1, 0]);
  assert.deepEqual(graph.inc.get('B'), [1, 0]);
  assert.deepEqual(graph.rank, [2, 1, 0]);
});
