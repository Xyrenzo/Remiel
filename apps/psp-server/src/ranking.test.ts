// Ranked search zone and dispatcher map (graph-reachability.ts): where to look first, drawn apart from the fix.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PspLastConfirmedFix, PspPredictedZone } from '@remiel/contracts/psp';
import { buildGraph } from '@remiel/core/graph';
import type { GraphEdgeInput } from '@remiel/core/graph';
import { DETOUR_LIMIT_MIN, graphReachability, slicePolyline } from './graph-reachability.ts';
import type { ReachabilityResult } from './zone.ts';

const KM = 0.009; // degrees of latitude per km, close enough for a test graph
const fix = (lon: number, lat: number): PspLastConfirmedFix => ({
  lat, lon, accuracy_m: 10, source: 'device_gps', status: 'observed', seq: 1, device_time_ms: 0, received_at_ms: 0,
});
const edge = (id: string, from: string, to: string, len: number, surface: GraphEdgeInput['surface'], a: [number, number], b: [number, number]): GraphEdgeInput =>
  ({ id, from, to, len, surface, geometry: { type: 'LineString', coordinates: [a, b] } });

// Planned route A → B → C → D (asphalt, 10 km each). From B a 5 km side road to X (5 min at 60 km/h), then
// 40 km off-road X → Y (160 min at 15 km/h), then Y → Z.
const A: [number, number] = [0, 0], B: [number, number] = [0, 10 * KM], C: [number, number] = [0, 20 * KM];
const D: [number, number] = [0, 30 * KM], X: [number, number] = [5 * KM, 10 * KM];
const Y: [number, number] = [45 * KM, 10 * KM], Z: [number, number] = [55 * KM, 10 * KM];
const graph = buildGraph([
  edge('ab', 'A', 'B', 10, 'asphalt', A, B), edge('bc', 'B', 'C', 10, 'asphalt', B, C), edge('cd', 'C', 'D', 10, 'asphalt', C, D),
  edge('bx', 'B', 'X', 5, 'asphalt', B, X), edge('xy', 'X', 'Y', 40, 'offroad', X, Y), edge('yz', 'Y', 'Z', 10, 'asphalt', Y, Z),
]);
const reach = graphReachability(graph, { source: 'test:ranking', synthetic: false });
const plan = { synthetic: false, edge_ids: ['ab', 'bc', 'cd'] };

test('search priority: planned route ahead, then within the detour limit, then the rest of the upper bound', () => {
  const zone = reach(fix(0, 5 * KM), 6 * 3_600, plan) as ReachabilityResult;
  const by = (id: string) => zone.intervals.filter(interval => interval.edge_id === id);
  // The fix is half-way along A → B: the route ahead starts there.
  assert.deepEqual(by('ab').map(i => [i.priority, Math.round(i.from_m)]), [[1, 5_000]]);
  assert.deepEqual([...by('bc'), ...by('cd')].map(i => i.priority), [1, 1]);
  // B → X is 5 min off the route; X → Y is near only for the first 25 min of its 160 (6.25 of 40 km).
  assert.deepEqual(by('bx').map(i => i.priority), [2]);
  const xy = by('xy');
  assert.deepEqual(xy.map(i => i.priority), [2, 3]);
  assert.ok(Math.abs(xy[0]!.to_m - 40_000 * (DETOUR_LIMIT_MIN - 5) / 160) < 1, JSON.stringify(xy));
  assert.deepEqual(by('yz').map(i => i.priority), [3]);
  // The list is in search order, and the totals per priority add up to the whole zone.
  const priorities = zone.intervals.map(i => i.priority!);
  assert.deepEqual(priorities, [...priorities].sort());
  const ranked = zone.ranking!;
  assert.equal(ranked.method, 'route_ahead_then_detour');
  assert.ok(Math.abs(ranked.km_by_priority['1'] - 25) < 1e-3, JSON.stringify(ranked));
  assert.ok(Math.abs(ranked.km_by_priority['1'] + ranked.km_by_priority['2'] + ranked.km_by_priority['3'] - zone.total_km) < 1e-6);
  // Earliest possible arrival grows along the route.
  assert.ok(by('cd')[0]!.reach_min! > by('bc')[0]!.reach_min!);
});

test('a short elapsed time keeps the zone to what is actually reachable', () => {
  const zone = reach(fix(0, 5 * KM), 3 * 60, plan) as ReachabilityResult; // 3 min at 60 km/h = 3 km
  assert.deepEqual(zone.intervals.map(i => [i.edge_id, i.priority, Math.round(i.from_m), Math.round(i.to_m)]), [['ab', 1, 5_000, 8_000]]);
});

test('the dispatcher map draws the fix, the plan and the ranked zone as separate features', () => {
  const at = fix(0, 5 * KM);
  const zone = { ...(reach(at, 6 * 3_600, plan) as ReachabilityResult), generated_at_ms: 1, elapsed_s: 21_600, status: 'inferred', confidence: null } as PspPredictedZone;
  const map = reach.map(zone, at, plan);
  assert.equal(map.type, 'FeatureCollection');
  const roles = map.features.map(feature => feature.properties.role);
  assert.equal(roles.filter(role => role === 'fix').length, 1);
  // The fix is on the first planned edge: the whole plan is ahead, joined into one line, with its two ends.
  assert.deepEqual(map.features.filter(feature => feature.properties.role === 'plan').map(feature => feature.properties.role === 'plan' && feature.properties.part), ['ahead']);
  assert.equal(roles.filter(role => role === 'plan_end').length, 2);
  assert.equal(map.elapsed_s, 21_600);
  // One multi-line per priority, drawn from the lowest priority up so priority 1 ends on top.
  const zones = map.features.filter(feature => feature.properties.role === 'zone');
  assert.deepEqual(zones.map(feature => feature.properties.role === 'zone' && feature.properties.priority), [3, 2, 1]);
  const point = map.features.find(feature => feature.properties.role === 'fix')!;
  assert.deepEqual(point.geometry.coordinates, [0, Math.round(5 * KM * 1e5) / 1e5]);
  // Priority 1 is the route ahead: it starts at the fix, not at A, and is 25 km long.
  const first = zones.at(-1)!;
  assert.ok(first.properties.role === 'zone' && Math.abs(first.properties.km - 25) < 0.05, JSON.stringify(first.properties));
  const starts = (first.geometry.coordinates as [number, number][][]).map(line => line[0]![1]);
  assert.ok(Math.abs(Math.min(...starts) - 5 * KM) < 1e-4, JSON.stringify(starts));
  const r5 = (value: number) => Math.round(value * 1e5) / 1e5;
  assert.deepEqual(map.bbox, [0, 0, r5(Z[0]), r5(D[1])]);
  // Without an alert zone, only the fix and the plan are drawn.
  assert.deepEqual(reach.map(null, at, plan).features.map(feature => feature.properties.role).sort(), ['fix', 'plan', 'plan_end', 'plan_end']);
});

test('the map splits the plan into the part already driven and the part ahead of the fix', () => {
  const at = fix(0, 15 * KM); // on B → C
  const map = reach.map(null, at, plan);
  const parts = map.features.filter(feature => feature.properties.role === 'plan');
  assert.deepEqual(parts.map(feature => feature.properties.role === 'plan' && feature.properties.part), ['passed', 'ahead']);
  const r5 = (value: number) => Math.round(value * 1e5) / 1e5;
  assert.deepEqual(parts[0]!.geometry.coordinates, [[0, 0], [0, r5(10 * KM)]]);
  const ends = map.features.filter(feature => feature.properties.role === 'plan_end');
  assert.deepEqual(ends.map(feature => [feature.properties.role === 'plan_end' && feature.properties.end, feature.geometry.coordinates]),
    [['start', [0, 0]], ['finish', [0, r5(30 * KM)]]]);
});

test('polyline slicing follows the length along the line', () => {
  const line = [[0, 0], [0, 1], [0, 3]] as const;
  assert.deepEqual(slicePolyline(line, 0.5, 1), [[0, 1.5], [0, 3]]);
  assert.deepEqual(slicePolyline(line, 0, 0.25), [[0, 0], [0, 0.75]]);
});

test('snapping through the grid index matches the nearest edge and stays fast on a large graph', () => {
  // 40 000 edges on a 200 × 200 lattice, about 1 km apart.
  const edges: GraphEdgeInput[] = [];
  const node = (x: number, y: number) => `${x}:${y}`;
  for (let x = 0; x < 200; x++) {
    for (let y = 0; y < 200; y++) {
      if (x + 1 < 200) edges.push(edge(`h${x}:${y}`, node(x, y), node(x + 1, y), 1, 'gravel', [x * KM, y * KM], [(x + 1) * KM, y * KM]));
      if (y + 1 < 200) edges.push(edge(`v${x}:${y}`, node(x, y), node(x, y + 1), 1, 'gravel', [x * KM, y * KM], [x * KM, (y + 1) * KM]));
    }
  }
  const big = graphReachability(buildGraph(edges), { source: 'test:lattice', synthetic: false });
  const started = performance.now();
  const zone = big(fix(100.3 * KM, 50 * KM), 30 * 60, { synthetic: false, edge_ids: [] }) as ReachabilityResult;
  const elapsed = performance.now() - started;
  // The fix lies on h100:50; 30 min at 40 km/h reaches 20 km of road distance.
  assert.ok(zone.intervals.some(i => i.edge_id === 'h100:50' && i.from_m < 400 && i.to_m === 1_000), JSON.stringify(zone.intervals.slice(0, 3)));
  assert.ok(zone.ranking!.compute_ms <= elapsed + 1);
  assert.ok(elapsed < 2_000, `zone took ${elapsed} ms`);
});
