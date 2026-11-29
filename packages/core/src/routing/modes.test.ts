import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildGraph, type GeoEvidence, type GraphEdgeInput, type RoutingGeoAttributes,
} from '../graph/index.ts';
import { createShortestPathBackend, kAlternatives, lexShortest, reachable, route } from './index.ts';

test('surface and risk inputs select different competition, fastest, safest, comfort, and fuel routes', () => {
  const graph = buildGraph([
    { id: 'direct', from: 'S', to: 'T', len: 3, surface: 'offroad', offroad: true, requires_4wd: true },
    { id: 'paved-1', from: 'S', to: 'P', len: 2, surface: 'asphalt', offroad: false, no_coverage: false },
    { id: 'paved-2', from: 'P', to: 'T', len: 2, surface: 'asphalt', offroad: false, no_coverage: false },
  ]);
  assert.deepEqual(route(graph, 'S', 'T', 'shortest')?.edgeIds, ['direct']);
  for (const mode of ['fastest', 'safest', 'comfort', 'fuel-efficient'] as const) {
    assert.deepEqual(route(graph, 'S', 'T', mode, { has4wd: false })?.edgeIds, ['paved-1', 'paved-2'], mode);
  }
  assert.deepEqual(kAlternatives(graph, 'S', 'T', 2, { mode: 'fastest' }).map(path => path.edgeIds),
    [['paved-1', 'paved-2'], ['direct']]);
});

const evidence = <T>(value: T, status: 'observed' | 'inferred', confidence: number): GeoEvidence<T> => ({
  value, status, confidence, source: 'test fixture', method: 'fixture',
});

test('Safest uses confidence and applies the rain and wind boundaries', () => {
  const edges: GraphEdgeInput[] = [
    { id: 'a', from: 'S', to: 'T', len: 10, surface: 'gravel', no_coverage: false },
    { id: 'b', from: 'S', to: 'T', len: 10, surface: 'gravel', no_coverage: false },
  ];
  const graph = buildGraph(edges, { geo: new Map<string, RoutingGeoAttributes>([
    ['a', { offroad: evidence(true, 'observed', 1) }],
    ['b', { offroad: evidence(true, 'inferred', 0.2) }],
  ]) });
  assert.deepEqual(route(graph, 'S', 'T', 'safest')?.edgeIds, ['b']);

  const weatherGraph = buildGraph([
    { ...edges[0]!, offroad: false, sor: true, open_terrain: true },
    { ...edges[1]!, offroad: false, sor: false, open_terrain: false, len: 11 },
  ]);
  assert.deepEqual(route(weatherGraph, 'S', 'T', 'safest', {
    weatherForEdge: () => ({ rainMm72h: 5, windGustMps: 15 }),
  })?.edgeIds, ['a']);
  assert.deepEqual(route(weatherGraph, 'S', 'T', 'safest', {
    weatherForEdge: () => ({ rainMm72h: 5.1 }),
  })?.edgeIds, ['b']);
  assert.deepEqual(route(weatherGraph, 'S', 'T', 'safest', {
    weatherForEdge: () => ({ windGustMps: 15.1 }),
  })?.edgeIds, ['b']);
});

test('Connected preserves a costlier label with a shorter current gap', () => {
  const graph = buildGraph([
    { id: 'short', from: 'S', to: 'M', len: 50, surface: 'asphalt', no_coverage: true },
    { id: 'covered', from: 'S', to: 'P', len: 20, surface: 'asphalt', no_coverage: false },
    { id: 'approach', from: 'P', to: 'M', len: 40, surface: 'asphalt', no_coverage: true },
    { id: 'tail', from: 'M', to: 'T', len: 60, surface: 'asphalt', no_coverage: true },
  ]);
  assert.deepEqual(route(graph, 'S', 'T', 'connected')?.edgeIds, ['covered', 'approach', 'tail']);
  assert.equal(route(graph, 'S', 'T', 'connected', { maxGapKm: 99.9999 }), null);
});

test('Connected can take a coverage detour and checks evidence before resetting the gap', () => {
  const edges: GraphEdgeInput[] = [
    { id: 'start', from: 'S', to: 'A', len: 70, surface: 'asphalt', no_coverage: true },
    { id: 'out', from: 'A', to: 'B', len: 2, surface: 'asphalt', no_coverage: false },
    { id: 'back', from: 'B', to: 'A', len: 1, surface: 'asphalt', no_coverage: false },
    { id: 'end', from: 'A', to: 'T', len: 70, surface: 'asphalt', no_coverage: true },
  ];
  assert.deepEqual(route(buildGraph(edges), 'S', 'T', 'connected')?.edgeIds, ['start', 'out', 'back', 'end']);
  const geo: ReadonlyMap<string, RoutingGeoAttributes> = new Map([
    ['out', { no_coverage: evidence(false, 'inferred', 0.9) }],
    ['back', { no_coverage: evidence(false, 'inferred', 0.9) }],
  ]);
  assert.equal(route(buildGraph(edges, { geo }), 'S', 'T', 'connected'), null);
});

test('Connected uses the driving time bound and prefers fewer edges at equal length', () => {
  const edges: GraphEdgeInput[] = [
    { id: 'a', from: 'S', to: 'P', len: 0, surface: 'offroad', no_coverage: true },
    { id: 'b', from: 'P', to: 'T', len: 30, surface: 'offroad', no_coverage: true },
    { id: 'c', from: 'P', to: 'P', len: 0, surface: 'offroad', no_coverage: true },
    { id: 'z', from: 'S', to: 'T', len: 30, surface: 'offroad', no_coverage: true },
  ];
  const graph = buildGraph(edges);
  assert.deepEqual(route(graph, 'S', 'T', 'connected')?.edgeIds, ['z']);
  assert.equal(route(graph, 'S', 'T', 'connected', { maxGapMinutes: 119.999 }), null);
});

test('time-bounded search includes partial directed intervals and exact budget endpoints', () => {
  const graph = buildGraph([
    { id: 'a', from: 'S', to: 'A', len: 10, surface: 'asphalt' },
    { id: 'b', from: 'A', to: 'B', len: 20, surface: 'gravel' },
    { id: 'c', from: 'B', to: 'C', len: 0, surface: 'offroad' },
    { id: 'unknown', from: 'B', to: 'Z', len: 1 },
  ]);
  assert.deepEqual(reachable(graph, { node: 'S' }, 16), {
    reached_nodes: [{ id: 'S', t_min: 0 }, { id: 'A', t_min: 10 }],
    edge_intervals: [
      { edge_id: 'a', from_frac: 0, to_frac: 1 },
      { edge_id: 'b', from_frac: 0, to_frac: 0.2 },
    ],
  });
  assert.deepEqual(reachable(graph, { edge: 'a', fraction: 0.7 }, 3)?.reached_nodes, [{ id: 'A', t_min: 3 }]);
  assert.deepEqual(reachable(graph, { node: 'S' }, 40)?.reached_nodes.map(node => node.id), ['S', 'A', 'B', 'C']);
  assert.equal(reachable(graph, { node: 'missing' }, 0), null);
});

test('reachability preserves disjoint portions of the same edge from a mid-edge start', () => {
  const graph = buildGraph([
    { id: 'go', from: 'A', to: 'B', len: 10, surface: 'asphalt' },
    { id: 'back', from: 'B', to: 'A', len: 1, surface: 'asphalt' },
  ]);
  assert.deepEqual(reachable(graph, { edge: 'go', fraction: 0.8 }, 5), {
    reached_nodes: [{ id: 'B', t_min: 2 }, { id: 'A', t_min: 3 }],
    edge_intervals: [
      { edge_id: 'back', from_frac: 0, to_frac: 1 },
      { edge_id: 'go', from_frac: 0, to_frac: 0.2 },
      { edge_id: 'go', from_frac: 0.8, to_frac: 1 },
    ],
  });
  assert.deepEqual(reachable(graph, { edge: 'go', fraction: 0.8 }, 11)?.edge_intervals.at(-1),
    { edge_id: 'go', from_frac: 0, to_frac: 1 });
});

test('BMSSP adapter shadows bounded and full distances and logs unavailability, mismatch, or error', () => {
  const graph = buildGraph([{ id: 'a', from: 'S', to: 'T', len: 3, surface: 'asphalt' }]);
  const features = { 'routing.backend': 'bmssp' } as const;
  const logs: string[] = [];
  const log = (message: string): void => { logs.push(message); };
  const baseline = createShortestPathBackend();
  const correct = createShortestPathBackend(features, { bmssp: baseline, log });
  assert.deepEqual(route(graph, 'S', 'T', 'fastest', { backend: correct }), route(graph, 'S', 'T', 'fastest'));
  assert.deepEqual(reachable(graph, { edge: 'a', fraction: 0.3 }, 2, correct),
    reachable(graph, { edge: 'a', fraction: 0.3 }, 2));
  assert.equal(logs.length, 0);
  const expected = lexShortest(graph, 'S', 'T');
  assert.equal(createShortestPathBackend(features, { bmssp: null, log }).name, 'dijkstra');
  const wrong = createShortestPathBackend(features, {
    bmssp: { distances: query => new Float64Array(query.graph.nodeIds.length) }, log,
  });
  assert.deepEqual(route(graph, 'S', 'T', 'shortest', { backend: wrong }), expected);
  const throwing = createShortestPathBackend(features, {
    bmssp: { distances: () => { throw new Error('fixture'); } }, log,
  });
  assert.deepEqual(route(graph, 'S', 'T', 'shortest', { backend: throwing }), expected);
  assert.deepEqual(logs.map(message => message.split(';')[0]),
    ['BMSSP backend unavailable', 'BMSSP distance mismatch', 'BMSSP backend failed']);
});
