import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildGraph } from '@remiel/core/graph';
import { estimateRouteEta } from '../eta/index.ts';
import { distanceToNoCoverageM, emptyNetworkHistory, planNetworkSync } from '../network/index.ts';
import { agentStep, initialAgentState } from '../psp-agent/index.ts';
import { clock, deadline, epoch, fix, plan, signal, token, tripId } from '../test-support/fixtures.ts';
import { coverageForRoute, createLocationPredictor, createRouteMatcher, graphFromGeoRoads, type PredictRoadGraph } from './index.ts';

const oneWayGraph = buildGraph([
  { id: 'a', from: 'start', to: 'junction', len: 1, surface: 'asphalt' },
  { id: 'b', from: 'junction', to: 'end', len: 1, surface: 'asphalt' },
  { id: 'side', from: 'junction', to: 'side-end', len: 0.5, surface: 'gravel' },
], { nodes: [
  { id: 'start', coordinates: [0, 0] }, { id: 'junction', coordinates: [0.009, 0] },
  { id: 'end', coordinates: [0.018, 0] }, { id: 'side-end', coordinates: [0.009, 0.0045] },
] });

test('server-clock reachability starts at an observed fix and respects directed edges and surface speeds', () => {
  const estimated = createLocationPredictor(oneWayGraph, 'synthetic test graph');
  const observed = fix(1, { lon: 0.0045, t: epoch + 7_200_000 });
  const confirmed = { fix: observed, seq: 7, received_at_server_ms: epoch };
  const zone = estimated(confirmed, epoch + 45_000, ['b']);
  assert.ok(zone);
  assert.equal(zone.kind, 'prediction');
  assert.equal(zone.confidence, null);
  assert.equal(zone.elapsed_s, 45);
  assert.equal(zone.last_confirmed.fix, observed);
  assert.equal('lat' in zone, false);
  assert.equal(zone.intervals[0]?.edge_id, 'b');
  const [b, a, side] = zone.intervals;
  assert.equal(a?.edge_id, 'a');
  assert.ok(Math.abs(a.from_m - 500) < 0.0001);
  assert.equal(a.to_m, 1_000);
  assert.ok(Math.abs(b!.to_m - 250) < 0.0001);
  assert.equal(side?.edge_id, 'side');
  assert.ok(Math.abs(side.to_m - 166.666667) < 0.0001);
  assert.equal(zone.offgraph_radius_m, observed.acc_m + 187.5);
  assert.equal(estimated(null, epoch), null);
  assert.equal(estimated(confirmed, epoch - 1), null);
  assert.equal(estimated({ ...confirmed, fix: fix(1, { lon: 1 }) }, epoch + 60_000)?.method, 'offgraph_buffer_only');
});

test('reciprocal road directions are reachable, and repeated route edges use prior progress for ties', () => {
  const graph = buildGraph([
    { id: 'east', from: 'a', to: 'b', len: 1, surface: 'asphalt' },
    { id: 'west', from: 'b', to: 'a', len: 1, surface: 'asphalt' },
  ], { nodes: [{ id: 'a', coordinates: [0, 0] }, { id: 'b', coordinates: [0.009, 0] }] });
  const point = fix(1, { lon: 0.0045 });
  const estimate = createLocationPredictor(graph, 'synthetic test graph');
  const zone = estimate({ fix: point, seq: 1, received_at_server_ms: epoch }, epoch + 15_000);
  assert.deepEqual(zone?.intervals.map(i => i.edge_id).sort(), ['east', 'west']);
  assert.ok(zone?.intervals.every(i => Math.abs(i.to_m - 750) < 0.001));
  const match = createRouteMatcher(graph, ['east', 'west', 'east']);
  assert.ok(match);
  assert.ok(Math.abs(match(point)!.route_progress_m - 500) < 0.001);
  assert.ok(Math.abs(match(point, 2_399)!.route_progress_m - 2_500) < 0.001);
  assert.equal(createRouteMatcher(graph, ['unknown edge']), null);
});

test('published Mangystau roads preserve inferred coverage and support ETA, matching and reachable intervals', () => {
  const data = new URL('../../../data/geo/', import.meta.url);
  const roads = JSON.parse(gunzipSync(readFileSync(new URL('roads.geojson.gz', data))).toString()) as PredictRoadGraph;
  const layer = JSON.parse(readFileSync(new URL('coverage.geojson', data), 'utf8')) as {
    features: { properties: { source: string; status: string } }[];
  };
  const graph = graphFromGeoRoads(roads);
  assert.equal(graph.edges.length, roads.features.length);
  assert.ok(graph.edges.length > 100_000);

  const boundary = graph.edges.findIndex((edge, index) => {
    if (graph.geoOf(index)?.no_coverage?.value !== false || !edge.geometry || !edge.surface) return false;
    return Array.from(graph.out(graph.to[index]!)).some(next => graph.geoOf(next)?.no_coverage?.value === true &&
      graph.edges[next]!.surface !== null && graph.edges[next]!.surface !== undefined);
  });
  assert.ok(boundary >= 0);
  const first = graph.edges[boundary]!;
  const following = Array.from(graph.out(graph.to[boundary]!)).find(next => graph.geoOf(next)?.no_coverage?.value === true &&
    graph.edges[next]!.surface != null)!;
  const route = [first.id, graph.edges[following]!.id];
  const coverage = coverageForRoute(graph, route);
  assert.ok(coverage);
  assert.equal(coverage[1]?.no_coverage?.status, 'inferred');
  assert.ok(coverage[1]?.no_coverage?.method);
  // Since COVERAGE round 2 an edge's source names the whole model (masts, settlements, reports, DEM),
  // while each layer feature keeps its own source; the layer must still hold inferred coverage features.
  assert.match(coverage[1]?.no_coverage?.source ?? '', /OpenStreetMap/);
  assert.ok(layer.features.some(feature => feature.properties.status === 'inferred' && feature.properties.source));
  assert.ok(estimateRouteEta(graph, route)?.expected_s);

  const [lon, lat] = first.geometry!.coordinates.at(-1)!;
  const observed = fix(1, { lon: lon!, lat: lat! });
  const match = createRouteMatcher(graph, route)!(observed);
  assert.equal(match?.kind, 'map_match');
  assert.ok(match);
  const distance = distanceToNoCoverageM(coverage, match.route_progress_m);
  assert.equal(distance, 0);
  assert.deepEqual(planNetworkSync(signal(), emptyNetworkHistory(), 0, distance, 100).checkpoint_reasons, ['coverage']);
  assert.equal(distanceToNoCoverageM([{ length_m: 2_000 }], 0), null);

  const activate = agentStep(initialAgentState(), { kind: 'user', cmd: { kind: 'activate', plan: {
    ...plan, synthetic: false, route_edge_ids: route.map(String), coverage_route: coverage,
  } } }, clock());
  const registered = agentStep(activate.state, { kind: 'sync_result', r: {
    kind: 'registered', request_id: activate.state.in_flight!.id, trip_id: tripId, token, deadline: deadline(),
  } }, clock());
  const approaching = agentStep(registered.state, { kind: 'gnss', fix: observed }, clock(1));
  assert.equal(approaching.state.distance_to_no_coverage_m, 0);
  const queued = approaching.effects.find(e => e.kind === 'outbox.enqueue');
  assert.equal(queued?.item.kind, 'checkpoint');
  if (queued?.item.kind === 'checkpoint') {
    assert.deepEqual(queued.item.checkpoint_reasons, ['coverage']);
    assert.equal(queued.item.fix, observed);
  }

  const estimate = createLocationPredictor(graph, 'OpenStreetMap, S5a pinned Mangystau graph');
  const confirmed = { fix: observed, seq: 1, received_at_server_ms: clock().wall_ms };
  const zone = estimate(confirmed, clock(60_000).wall_ms, route);
  assert.ok(zone);
  assert.ok(zone.intervals.some(interval => interval.edge_id === route[1]));
  assert.equal(zone.last_confirmed, confirmed);
  assert.ok(zone.total_km > 0);
});
