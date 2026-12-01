import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGraph } from '../parse/graph.ts';
import { parseTrip } from '../parse/trip.ts';
import { buildEvaluation } from './build.ts';
import { fallbackRouter } from './router.ts';
import { minutesRounded, kmRounded1, ratioRounded, NS_PER_MIN } from '../num/index.ts';

type E = { id: string | number; from: string; to: string; km: number | string; surface?: string; [k: string]: unknown };
function graph(edges: E[], coords: Record<string, [number, number]> = {}) {
  return parseGraph({
    type: 'FeatureCollection',
    features: edges.map((e) => {
      const { km, ...rest } = e;
      const props: Record<string, unknown> = { offroad: false, requires_4wd: false, no_coverage: false, sor: false, open_terrain: false, restricted: false, surface: 'asphalt', ...rest, length_km: km };
      const a = coords[e.from], b = coords[e.to];
      return { type: 'Feature', properties: props, geometry: a && b ? { type: 'LineString', coordinates: [a, b] } : null };
    }),
  });
}
const base = {
  vehicle: { drive: '4WD', full_range_km: 200, fuel_fraction: 0.5 }, vehicles: 1, people: 2, water_l: 12,
  weather: { temp_c: 18, gust_m_s: 3, rain_72h_mm: 0 },
};
const T001 = { trip_id: 'T-001', days: [{ day: 1, nodes: ['A', 'C'], start_at: '2026-11-28T14:00:00+05:00', stops: [], night_windows: [{ node: 'C', sunset_at: '2026-11-28T17:00:00+05:00', next_sunrise_at: '2026-11-29T08:00:00+05:00' }] }], ...base };
const G001 = graph([{ id: 'e1', from: 'A', to: 'B', km: 60 }, { id: 'e2', from: 'B', to: 'C', km: 30, surface: 'dirt' }]);

test('T-001: one leg 90 km / 120 min, arrival 16:00, one fuel interval A-C with range 100 km', () => {
  const ev = buildEvaluation(parseTrip(T001, 'x'), G001);
  const leg = ev.days[0]!.legs[0]!;
  assert.equal(leg.id, 'A-C');
  assert.ok(leg.distance_nkm.known && kmRounded1(leg.distance_nkm.value) === 90);
  assert.ok(leg.drive_ns.known && minutesRounded(leg.drive_ns.value) === 120);
  assert.ok(leg.arrive.known && leg.arrive.value.iso === '2026-11-28T16:00:00+05:00');
  assert.ok(ev.fuel.intervals.known);
  const [iv] = ev.fuel.intervals.value;
  assert.equal(iv!.id, 'A-C');
  assert.ok(iv!.start_range_nkm.known && ratioRounded(iv!.start_range_nkm.value, 0) === 100e9);
  assert.deepEqual([...ev.defaulted].sort(), ['fuel_stations', 'parkings', 'permit_zones', 'points', 'sacred_points']);
  assert.deepEqual(ev.issues, []);
  const arr = ev.days[0]!.arrivals[1]!;
  assert.ok(arr.night_windows.known && arr.night_windows.value[0]!.source === 'input');
});

test('GRAPH router and CORE fallback router give the same legs', () => {
  const a = buildEvaluation(parseTrip(T001, 'x'), G001);
  const b = buildEvaluation(parseTrip(T001, 'x'), G001, { router: fallbackRouter });
  assert.deepEqual(a.edges.known && a.edges.value.map((e) => e.edge_id), b.edges.known && b.edges.value.map((e) => e.edge_id));
});

test('F-01: explicit null collection is an issue, absent is none', () => {
  const ev = buildEvaluation(parseTrip({ ...T001, fuel_stations: null }, 'x'), G001);
  assert.ok(ev.issues.some((i) => i.path === 'fuel_stations' && i.kind === 'null'));
  assert.ok(!ev.defaulted.includes('fuel_stations'));
});

test('stops: dwell at an intermediate node shifts arrival but not drive time (ТЗ L69, DEF-17)', () => {
  const t = { ...T001, days: [{ ...T001.days[0]!, stops: [{ node: 'B', duration_min: 45 }] }] };
  const ev = buildEvaluation(parseTrip(t, 'x'), G001);
  const d = ev.days[0]!;
  assert.ok(d.drive_ns.known && d.drive_ns.value === 120 * NS_PER_MIN);
  assert.ok(d.legs[0]!.arrive.known && d.legs[0]!.arrive.value.iso === '2026-11-28T16:45:00+05:00');
  assert.equal(d.stops[0]!.applied, true);
});

test('stop not on path → warning, ignored', () => {
  const t = { ...T001, days: [{ ...T001.days[0]!, stops: [{ node: 'Z', duration_min: 45 }] }] };
  const ev = buildEvaluation(parseTrip(t, 'x'), G001);
  assert.ok(ev.warnings.some((w) => w.code === 'stop_not_on_path'));
  assert.ok(ev.days[0]!.legs[0]!.arrive.known && ev.days[0]!.legs[0]!.arrive.value.iso === '2026-11-28T16:00:00+05:00');
});

test('fuel: station on path starts a new interval with full range; multi-day does not refuel', () => {
  const g = graph([{ id: 'a', from: 'A', to: 'B', km: 50 }, { id: 'b', from: 'B', to: 'C', km: 70 }, { id: 'c', from: 'C', to: 'D', km: 40 }]);
  const t = { ...base, trip_id: 'F', fuel_stations: ['B'], days: [
    { day: 1, nodes: ['A', 'C'], start_at: '2026-11-28T09:00:00+05:00', stops: [] },
    { day: 2, nodes: ['C', 'D'], start_at: '2026-11-29T09:00:00+05:00', stops: [] }] };
  const ev = buildEvaluation(parseTrip(t, 'x'), g);
  assert.ok(ev.fuel.intervals.known);
  const ivs = ev.fuel.intervals.value;
  assert.deepEqual(ivs.map((i) => i.id), ['A-B', 'B-D']);
  assert.equal(ivs[1]!.end_day, 2);
  assert.ok(ivs[1]!.length_nkm.known && ivs[1]!.length_nkm.value === 110e9);
  assert.ok(ivs[1]!.start_range_nkm.known && ratioRounded(ivs[1]!.start_range_nkm.value, 0) === 200e9);
});

test('coverage: adjacent no_coverage edges are summed across days; covered edge breaks', () => {
  const g = graph([
    { id: 'a', from: 'A', to: 'B', km: 60, no_coverage: true }, { id: 'b', from: 'B', to: 'C', km: '50.5', no_coverage: true },
    { id: 'c', from: 'C', to: 'D', km: 10 }, { id: 'd', from: 'D', to: 'E', km: 5, no_coverage: true }]);
  const t = { ...base, trip_id: 'C', days: [
    { day: 1, nodes: ['A', 'B'], start_at: '2026-11-28T09:00:00+05:00', stops: [] },
    { day: 2, nodes: ['B', 'E'], start_at: '2026-11-29T09:00:00+05:00', stops: [] }] };
  const ev = buildEvaluation(parseTrip(t, 'x'), g);
  assert.ok(ev.coverage_gaps.known);
  const gs = ev.coverage_gaps.value;
  assert.deepEqual(gs.map((x) => [x.id, x.end_day]), [['A-C', 2], ['D-E', 2]]);
  assert.ok(gs[0]!.length_nkm.known && gs[0]!.length_nkm.value === 110_500_000_000);
});

test('unknown node → issue at days[i].nodes[j]; unknown surface → drive unknown', () => {
  const ev = buildEvaluation(parseTrip({ ...T001, days: [{ ...T001.days[0]!, nodes: ['A', 'Q'] }] }, 'x'), G001);
  assert.ok(ev.issues.some((i) => i.path === 'days[0].nodes[1]'));
  assert.equal(ev.edges.known, false);
  const g = graph([{ id: 'e1', from: 'A', to: 'C', km: 10, surface: 'lava' }]);
  const ev2 = buildEvaluation(parseTrip(T001, 'x'), g);
  assert.equal(ev2.days[0]!.legs[0]!.drive_ns.known, false);
  assert.equal(ev2.days[0]!.legs[0]!.distance_nkm.known, true);
});

test('NOAA windows when no input windows but coordinates exist (DEF-05)', () => {
  const g = graph([{ id: 'e1', from: 'A', to: 'C', km: 60 }], { A: [51.0, 43.6], C: [51.2, 43.65] });
  const t = { ...T001, days: [{ ...T001.days[0]!, night_windows: [] }] };
  const ev = buildEvaluation(parseTrip(t, 'x'), g);
  const a = ev.days[0]!.arrivals[1]!;
  assert.ok(a.night_windows.known && a.night_windows.value.length === 2 && a.night_windows.value[0]!.source === 'noaa');
  // No coordinates and no input windows: NOAA at a regional stand-in point (model/night.ts), labelled as such.
  const ev2 = buildEvaluation(parseTrip(t, 'x'), G001);
  const b = ev2.days[0]!.arrivals[1]!;
  assert.ok(b.night_windows.known && b.night_windows.value.length === 2 && b.night_windows.value[0]!.source === 'noaa_regional');
  assert.ok(ev2.warnings.some(w => w.code === 'night_window_regional'));
});

test('water per person per day = water / people / len(days)', () => {
  const ev = buildEvaluation(parseTrip({ ...T001, water_l: 20 }, 'x'), G001);
  assert.ok(ev.water.per_person_day_l.known && ratioRounded(ev.water.per_person_day_l.value, 2) === 10);
});

test('permit zone by edge and restricted flag; sacred visit once per day', () => {
  const g = graph([{ id: 'e1', from: 'A', to: 'B', km: 10 }, { id: 'e2', from: 'B', to: 'C', km: 10, restricted: true }]);
  const t = { ...T001, permit_zones: [{ id: 'Z1', edges: ['e1'] }], sacred_points: [{ node: 'B', place_id: 'beket-ata' }] };
  const ev = buildEvaluation(parseTrip(t, 'x'), g);
  assert.deepEqual(ev.permit_hits.map((h) => [h.zone_id, h.via]), [['Z1', 'edge'], ['e2', 'restricted_flag']]);
  assert.deepEqual(ev.sacred_visits.map((s) => [s.node, s.day, s.place_id]), [['B', 1, 'beket-ata']]);
});

test('determinism: building twice gives deep-equal evaluations', () => {
  assert.deepEqual(buildEvaluation(parseTrip(T001, 'x'), G001), buildEvaluation(parseTrip(T001, 'x'), G001));
});
