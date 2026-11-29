// Every extended mode against an exhaustive oracle on small random graphs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import {
  buildGraph, NANO_KM_PER_KM, TIME2_PER_MINUTE, type GraphEdgeInput, type Surface,
} from '../graph/index.ts';
import { kAlternatives, reachable, route, type AdditiveMode } from './index.ts';

const SPEED: Record<Surface, number> = { asphalt: 60, gravel: 40, dirt: 30, offroad: 15 };
const COMFORT: Record<Surface, number> = { asphalt: 1, gravel: 1.5, dirt: 2.2, offroad: 3.8 };
const FUEL: Record<Surface, number> = { asphalt: 1, gravel: 1.1, dirt: 1.3, offroad: 1.7 };
const KM = NANO_KM_PER_KM;

const flag = fc.constantFrom<boolean | null>(true, false, null);
function graphs(maxNodes: number, maxEdges: number, lengths: readonly number[]) {
  return fc.integer({ min: 2, max: maxNodes }).chain(nodeCount => {
    const node = fc.integer({ min: 0, max: nodeCount - 1 });
    return fc.record({
      nodeCount: fc.constant(nodeCount),
      source: node,
      target: node,
      edges: fc.array(fc.record({
        from: node,
        to: node,
        len: fc.constantFrom(...lengths),
        surface: fc.constantFrom<Surface | null>('asphalt', 'gravel', 'dirt', 'offroad', null),
        offroad: flag, no_coverage: flag, open_terrain: flag, sor: flag, requires_4wd: flag,
      }), { minLength: 1, maxLength: maxEdges }),
    }).map(input => ({
      ...input,
      edges: input.edges.map((edge, id): GraphEdgeInput => ({ id, ...edge })),
    }));
  });
}
type Input = ReturnType<typeof graphs> extends fc.Arbitrary<infer T> ? T : never;

const build = (input: Input) => buildGraph(input.edges,
  { nodes: Array.from({ length: input.nodeCount }, (_, id) => ({ id })) });

/** Independent statement of each additive mode's per-edge objective; Infinity excludes the edge. */
function objective(edge: GraphEdgeInput, mode: AdditiveMode, has4wd: boolean, rain: number, gust: number): number {
  const length = Math.round(edge.len * KM);
  const likelihood = (value: boolean | null | undefined): number => (value == null ? 0.5 : Number(value));
  switch (mode) {
    case 'shortest': return length;
    case 'fastest': return edge.surface == null ? Infinity : length * (120 / SPEED[edge.surface]);
    case 'comfort': return Math.round(length * COMFORT[edge.surface ?? 'offroad']);
    case 'fuel-efficient': return Math.round(length * FUEL[edge.surface ?? 'offroad']);
    case 'safest': {
      if ((!has4wd && edge.requires_4wd) || (rain > 5 && edge.sor)) return Infinity;
      const penalty = 0.5 * likelihood(edge.offroad) + 0.35 * likelihood(edge.no_coverage) +
        (gust > 15 ? 0.3 * likelihood(edge.open_terrain) : 0);
      return Math.round(length * (1000 + Math.round(1000 * penalty)) / 1000);
    }
  }
}

function simplePaths(input: Input, cost: (edge: GraphEdgeInput) => number) {
  const found: { cost: number; ids: number[] }[] = [];
  const visited = new Set([input.source]);
  const ids: number[] = [];
  (function visit(node: number, total: number): void {
    if (node === input.target) {
      found.push({ cost: total, ids: ids.slice() });
      return;
    }
    for (const edge of input.edges) {
      const next = edge.to as number;
      const weight = cost(edge);
      if (edge.from !== node || visited.has(next) || weight === Infinity) continue;
      visited.add(next);
      ids.push(edge.id as number);
      visit(next, total + weight);
      ids.pop();
      visited.delete(next);
    }
  })(input.source, 0);
  return found.sort((a, b) => a.cost - b.cost || compareIds(a.ids, b.ids));
}

function compareIds(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

for (const mode of ['shortest', 'fastest', 'safest', 'comfort', 'fuel-efficient'] as const) {
  test(`${mode}: best route and 4 Yen alternatives equal exhaustive search on 1,500 graphs`, () => {
    fc.assert(fc.property(
      graphs(6, 14, [0, 1, 2, 3, 5]), fc.boolean(), fc.constantFrom(0, 5, 6), fc.constantFrom(10, 15, 16),
      (input, has4wd, rain, gust) => {
        const graph = build(input);
        const options = { has4wd, weatherForEdge: () => ({ rainMm72h: rain, windGustMps: gust }) };
        const expected = simplePaths(input, edge => objective(edge, mode, has4wd, rain, gust));
        const best = route(graph, input.source, input.target, mode, options);
        assert.deepEqual(best && { cost: best.cost, ids: best.edgeIds }, expected[0] ?? null);
        assert.deepEqual(
          kAlternatives(graph, input.source, input.target, 4, { ...options, mode })
            .map(path => ({ cost: path.cost, ids: path.edgeIds })),
          expected.slice(0, 4));
      }), { seed: 300, numRuns: 1500 });
  });
}

/** All walks (nodes may repeat) up to `maxHops`, keeping the best that respects both gap limits. */
function connectedOracle(input: Input, maxGapKm: number, maxGapMinutes: number, maxHops: number) {
  let best = null as { cost: number; ids: number[] } | null;
  const ids: number[] = [];
  (function visit(node: number, total: number, gapKm: number, gapMinutes: number): void {
    if (node === input.target) {
      const better = best === null || total < best.cost || (total === best.cost &&
        (ids.length < best.ids.length || (ids.length === best.ids.length && compareIds(ids, best.ids) < 0)));
      if (better) best = { cost: total, ids: ids.slice() };
      return;
    }
    if (ids.length === maxHops || (best !== null && total > best.cost)) return;
    for (const edge of input.edges) {
      if (edge.from !== node) continue;
      const covered = edge.no_coverage === false;
      const minutes = edge.surface == null ? Infinity : edge.len * 60 / SPEED[edge.surface];
      const km = covered ? 0 : gapKm + edge.len;
      const time = covered ? 0 : gapMinutes + minutes;
      if (km > maxGapKm || time > maxGapMinutes) continue;
      ids.push(edge.id as number);
      visit(edge.to as number, total + Math.round(edge.len * KM), km, time);
      ids.pop();
    }
  })(input.source, 0, 0, 0);
  return best;
}

test('connected: result equals an exhaustive walk search on 3,000 graphs', () => {
  let routed = 0;
  let detours = 0;
  fc.assert(fc.property(
    graphs(4, 7, [10, 20, 30, 50]), fc.constantFrom(40, 60, 100), fc.constantFrom(45, 90, 120),
    (input, maxGapKm, maxGapMinutes) => {
      const result = route(build(input), input.source, input.target, 'connected', { maxGapKm, maxGapMinutes });
      const expected = connectedOracle(input, maxGapKm, maxGapMinutes, 10);
      assert.deepEqual(result && { cost: result.cost, ids: result.edgeIds }, expected);
      if (!result) return;
      routed++;
      const visited = [input.source, ...result.edgeIndices.map(i => input.edges[i]!.to as number)];
      if (new Set(visited).size < visited.length) detours++;
    }), { seed: 301, numRuns: 3000 });
  assert.ok(routed > 500, `routed=${routed}, repeated-node walks=${detours}`);
});

test('reachable: node times and edge intervals equal exhaustive search on 2,000 graphs', () => {
  fc.assert(fc.property(graphs(6, 14, [0, 1, 2, 3, 5]), fc.integer({ min: 0, max: 30 }), (input, budget) => {
    const graph = build(input);
    const minutes = (edge: GraphEdgeInput): number =>
      edge.surface == null ? Infinity : edge.len * 60 / SPEED[edge.surface];
    const times = new Map<number, number>();
    for (let node = 0; node < input.nodeCount; node++) {
      const best = simplePaths({ ...input, target: node }, minutes)[0];
      if (best && best.cost <= budget) times.set(node, best.cost);
    }
    const result = reachable(graph, { node: input.source }, budget)!;
    assert.deepEqual(new Map(result.reached_nodes.map(node => [node.id, node.t_min])), times);
    const intervals = input.edges.flatMap(edge => {
      const start = times.get(edge.from as number);
      const duration = minutes(edge);
      if (start === undefined || duration === Infinity) return [];
      return [{ edge_id: edge.id, from_frac: 0, to_frac: duration <= budget - start ? 1 : (budget - start) / duration }];
    });
    assert.deepEqual(result.edge_intervals, intervals);
    assert.ok(result.reached_nodes.every(node => node.t_min * TIME2_PER_MINUTE <= budget * TIME2_PER_MINUTE));
  }), { seed: 302, numRuns: 2000 });
});
