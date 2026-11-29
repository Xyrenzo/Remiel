import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import fc from 'fast-check';
import { buildGraph, type CsrGraph, type GraphEdgeInput, type Surface } from '../graph/index.ts';
import { bmsspDistances } from './bmssp/index.ts';
import { createShortestPathBackend, kAlternatives, reachable, route } from './index.ts';
import { dijkstra, type DistanceQuery } from './search.ts';

const BMSSP = { 'routing.backend': 'bmssp' } as const;

/** A backend that must never need its fallback: any log line fails the test. */
const strictBackend = () => createShortestPathBackend(BMSSP, { log: message => assert.fail(message) });

const arbitrary = fc.integer({ min: 1, max: 40 }).chain(n => fc.record({
  n: fc.constant(n),
  edges: fc.array(fc.record({
    from: fc.integer({ min: 0, max: n - 1 }),
    to: fc.integer({ min: 0, max: n - 1 }),
    len: fc.constantFrom(0, 0, 0.1, 0.2, 0.3, 1, 1, 2, 7.5),
    surface: fc.constantFrom<Surface | null>('asphalt', 'gravel', 'dirt', 'offroad', null),
  }), { maxLength: 4 * n }),
  source: fc.integer({ min: 0, max: n - 1 }),
  direction: fc.constantFrom<'forward' | 'reverse'>('forward', 'reverse'),
  useTime: fc.boolean(),
  // Fractions of the farthest finite distance; null means unbounded.
  bound: fc.option(fc.double({ min: 0, max: 1.1, noNaN: true })),
  initial: fc.double({ min: 0, max: 0.4, noNaN: true }),
}));

test('BMSSP distances equal Dijkstra on 5,000 random graphs, bounded and unbounded', () => {
  let bounded = 0;
  let onLimit = 0;
  fc.assert(fc.property(arbitrary, input => {
    const graph = buildGraph(input.edges.map((edge, id) => ({ id, ...edge })),
      { nodes: Array.from({ length: input.n }, (_, id) => ({ id })) });
    const base: DistanceQuery = {
      graph, source: graph.nodeIndex(input.source)!, direction: input.direction,
      weights: input.useTime ? graph.time2 : graph.lengthNkm,
    };
    const full = dijkstra(base);
    assert.deepEqual(bmsspDistances(base), full);
    if (input.bound === null) return;
    bounded++;
    const farthest = full.reduce((max, d) => (d !== Infinity && d > max ? d : max), 0);
    const initialDistance = Math.floor(farthest * input.initial);
    // Use an exact settled distance half of the time, so the inclusive limit is exercised.
    const candidates = Array.from(full).filter(d => d !== Infinity).sort((a, b) => a - b);
    const maxDistance = input.bound < 0.5
      ? candidates[Math.floor(input.bound * 2 * candidates.length)]! + initialDistance
      : Math.floor(farthest * input.bound);
    const query = { ...base, maxDistance, initialDistance };
    const expected = dijkstra(query);
    if (expected.includes(maxDistance)) onLimit++;
    assert.deepEqual(bmsspDistances(query), expected);
  }), { seed: 20261129, numRuns: 5000 });
  assert.ok(bounded > 1000 && onLimit > 100, `coverage: bounded=${bounded}, onLimit=${onLimit}`);
});

function grid(side: number): CsrGraph {
  const edges: GraphEdgeInput[] = [];
  const surfaces: Surface[] = ['asphalt', 'gravel', 'dirt', 'offroad'];
  let state = 7;
  const next = (limit: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % limit;
  };
  for (let node = 0; node < side * side; node++) {
    for (const other of [node % side < side - 1 ? node + 1 : -1, node + side < side * side ? node + side : -1]) {
      if (other < 0) continue;
      for (const [from, to] of [[node, other], [other, node]] as const) {
        if (next(20) === 0) continue;
        edges.push({ id: edges.length, from, to, len: (next(5000) + 1) / 1000, surface: surfaces[next(4)]! });
      }
    }
  }
  return buildGraph(edges);
}

test('BMSSP matches Dijkstra on a 10,000-node road-like grid and changes no mode result', () => {
  const graph = grid(100);
  const backend = strictBackend();
  assert.equal(backend.name, 'bmssp');
  for (const source of [0, 4321, graph.nodeIds.length - 1]) {
    for (const weights of [graph.lengthNkm, graph.time2]) {
      const query: DistanceQuery = { graph, source, direction: 'reverse', weights };
      assert.deepEqual(backend.distances(query), dijkstra(query));
    }
  }
  const from = graph.nodeIds[0]!;
  const to = graph.nodeIds[4321]!;
  for (const mode of ['shortest', 'fastest', 'safest', 'comfort', 'fuel-efficient'] as const) {
    assert.deepEqual(route(graph, from, to, mode, { backend }), route(graph, from, to, mode), mode);
  }
  assert.deepEqual(kAlternatives(graph, from, graph.nodeIds[303]!, 3, { backend }),
    kAlternatives(graph, from, graph.nodeIds[303]!, 3));
  for (const minutes of [0, 15, 60]) {
    assert.deepEqual(reachable(graph, { edge: 0, fraction: 0.37 }, minutes, backend),
      reachable(graph, { edge: 0, fraction: 0.37 }, minutes));
  }
});

test('the default configuration selects Dijkstra', () => {
  assert.equal(createShortestPathBackend().name, 'dijkstra');
  const config = JSON.parse(readFileSync(new URL('../../../../config/features.json', import.meta.url), 'utf8'));
  assert.equal(createShortestPathBackend(config).name, 'dijkstra');
});

test('the bundled BMSSP is the validated research implementation', () => {
  const read = (path: string): string =>
    readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(read('./bmssp/bmssp.mjs'), read('../../../../research/bmssp/bmssp.mjs'));
});
