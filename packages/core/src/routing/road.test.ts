// Contract wiring: GeoJSON → CORE's parser → CSR → competition router, checked against R3.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import fc from 'fast-check';
import { fromRoadGraph, GEO_CONFIDENCE_SCORE } from '../graph/road.ts';
import { fallbackRouter } from '../model/router.ts';
import { parseGraph, type RoadGraph } from '../parse/graph.ts';
import { graphRouter, lexShortest, reachable, route } from './index.ts';

type Id = string | number;

/** Code-point order, written independently of the parser and of the CSR. */
function ordinal(a: Id, b: Id): number {
  const x = [...String(a)];
  const y = [...String(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const delta = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (delta !== 0) return delta;
  }
  return x.length - y.length;
}

const stringIds = ['e10', 'e2', 'e1', 'e01', 'E1', 'A', 'b', '9', '10', 'e100', 'e20', 'e11', 'e3', 'ä', 'Ж',
  '🛣', '', 'x3'];
const numericIds = [100, 21, 11, 3, 200, 5, 6, 7, 80, 9, 12, 150, 16, 1, 17, 2, 19, 30];

interface RawEdge { id: Id; from: string; to: string; length_km: number | string }
interface Input { edges: RawEdge[]; source: string; target: string; order: (a: Id, b: Id) => number }

const arbitrary = fc.record({
  nodeCount: fc.integer({ min: 2, max: 7 }),
  kind: fc.constantFrom('string', 'number', 'mixed'),
  lengths: fc.constantFrom([0, 0, 1, 2], [0.1, 0.2, 0.3, 0.5, 0.7, 0.4], [1, 2, 3], [0, 0.125, 1, 2.5]),
  asText: fc.boolean(),
}).chain(({ nodeCount, kind, lengths, asText }) => {
  const node = fc.integer({ min: 0, max: nodeCount - 1 }).map(i => `N${i}`);
  const pool: Id[] = kind === 'number' ? numericIds : kind === 'string' ? stringIds
    : stringIds.map((id, i) => (i % 2 === 0 ? numericIds[i]! : id));
  return fc.record({
    source: node,
    target: node,
    ids: fc.shuffledSubarray(pool, { minLength: nodeCount, maxLength: Math.min(3 * nodeCount, pool.length) }),
  }).chain(({ source, target, ids }) =>
    fc.array(fc.record({ from: node, to: node, len: fc.constantFrom(...lengths) }),
      { minLength: ids.length, maxLength: ids.length }).map((values): Input => ({
      source,
      target,
      edges: ids.map((id, i) => ({
        id, from: values[i]!.from, to: values[i]!.to,
        length_km: asText ? String(values[i]!.len) : values[i]!.len,
      })),
      // The parser's rule: numeric order only if every raw ID was a JSON number (ADR-003).
      order: ids.every(id => typeof id === 'number') ? (a, b) => Number(a) - Number(b) : ordinal,
    })));
});

const parse = (edges: readonly object[], nodes: readonly string[] = []): RoadGraph => parseGraph({
  type: 'FeatureCollection',
  features: [
    ...edges.map(properties => ({ type: 'Feature', geometry: null, properties })),
    ...nodes.map(id => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [51, 43] }, properties: { id } })),
  ],
});

const r3ModulePath = '../../../../research/r3-routing/lexsp.mjs';
const r3 = await import(r3ModulePath) as {
  buildGraph(edges: object[], order: Input['order']): { nodeIdx: Map<string, number> };
  lexShortest(graph: { nodeIdx: Map<string, number> }, from: number, to: number):
    { lenFixed: number; edges: number[] } | null;
};

function reference({ edges, source, target, order }: Input) {
  if (source === target) return { length: 0, ids: [] as string[] };
  const graph = r3.buildGraph(edges.map(e => ({ id: e.id, from: e.from, to: e.to, len: Number(e.length_km) })), order);
  const from = graph.nodeIdx.get(source);
  const to = graph.nodeIdx.get(target);
  if (from === undefined || to === undefined) return null;
  const path = r3.lexShortest(graph, from, to);
  return path && { length: path.lenFixed, ids: path.edges.map(i => String(edges[i]!.id)) };
}

function check(input: Input, mutate = (road: RoadGraph): RoadGraph => road): void {
  const road = mutate(parse(input.edges, [input.source, input.target]));
  const result = graphRouter.lexShortest(road, input.source, input.target);
  const summary = result.ok
    ? { length: result.length_nkm, ids: result.edges.map(i => road.edges[i]!.id) }
    : null;
  assert.deepEqual(summary, reference(input));
}

test('parsed contract graphs route exactly like R3 on 6,000 graphs (0 mismatches)', () => {
  fc.assert(fc.property(arbitrary, input => check(input)), { seed: 91, numRuns: 6000 });
});

test('graphRouter agrees with CORE’s fallback router, including failures', () => {
  fc.assert(fc.property(arbitrary, fc.boolean(), (input, unknown) => {
    const road = parse(input.edges, [input.source, input.target]);
    const target = unknown ? 'missing' : input.target;
    assert.deepEqual(graphRouter.lexShortest(road, input.source, target),
      fallbackRouter.lexShortest(road, input.source, target));
  }), { seed: 92, numRuns: 2000 });
});

test('the contract property rejects an ID-order mutation of the parsed rank', () => {
  // Re-rank by plain string order: wrong for all-numeric ID sets, where "100" sorts before "21".
  const mutate = (road: RoadGraph): RoadGraph => {
    const sorted = road.edges.map((_, i) => i).sort((a, b) => ordinal(road.edges[a]!.id, road.edges[b]!.id));
    const rank = new Array<number>(sorted.length);
    sorted.forEach((edge, position) => { rank[edge] = position; });
    return { ...road, rank };
  };
  const result = fc.check(fc.property(arbitrary, input => check(input, mutate)), { seed: 91, numRuns: 6000 });
  assert.equal(result.failed, true);
});

test('all node pairs of the published synthetic graph match the fallback router', () => {
  const road = parseGraph(JSON.parse(readFileSync(
    new URL('../../../../data/trips_graphs/synthetic.geojson', import.meta.url), 'utf8')));
  assert.ok(road.edges.length > 0);
  const nodes = [...road.nodes.keys()];
  for (const from of nodes) {
    for (const to of nodes) {
      assert.deepEqual(graphRouter.lexShortest(road, from, to), fallbackRouter.lexShortest(road, from, to));
    }
  }
});

test('an edge without a valid length stays indexed and is never routed or reached', () => {
  const road = parse([
    { id: 'unknown', from: 'S', to: 'T', surface: 'asphalt' },
    { id: 'known', from: 'S', to: 'T', length_km: 5, surface: 'asphalt', no_coverage: false },
  ]);
  const graph = fromRoadGraph(road);
  assert.equal(fromRoadGraph(road), graph);
  assert.equal(graph.edges.length, 2);
  assert.deepEqual(lexShortest(graph, 'S', 'T')?.edgeIndices, [1]);
  for (const mode of ['fastest', 'safest', 'connected', 'comfort', 'fuel-efficient'] as const) {
    assert.deepEqual(route(graph, 'S', 'T', mode)?.edgeIds, ['known'], mode);
  }
  assert.deepEqual(reachable(graph, { node: 'S' }, 60)?.edge_intervals.map(i => i.edge_id), ['known']);
});

test('defaulted flags read as unknown and geo.ts provenance keeps its status', () => {
  const record = (value: boolean, status: string, confidence: string) =>
    ({ value, status, confidence, source: 'test fixture', method: 'fixture' });
  const road = parse([
    { id: 'bare', from: 'S', to: 'T', length_km: 150, surface: 'asphalt' },
    {
      id: 'geo', from: 'S', to: 'T', length_km: 151, surface: 'asphalt', no_coverage: false,
      provenance: {
        no_coverage: record(false, 'inferred', 'low'),
        offroad: { value: null, confidence: null, status: 'unknown', source: 'x', method: 'y' },
        sor: record(true, 'observed', 'certain'),
        open_terrain: 'garbage',
      },
    },
  ]);
  const graph = fromRoadGraph(road);
  assert.equal(graph.edges[0]!.no_coverage, null);
  assert.equal(graph.geoOf(0), undefined);
  const geo = graph.geoOf(1)!;
  assert.deepEqual([geo.no_coverage?.status, geo.no_coverage?.confidence], ['inferred', GEO_CONFIDENCE_SCORE.low]);
  assert.equal(geo.offroad?.status, 'unknown');
  assert.equal(geo.sor?.confidence, 0);
  assert.equal(geo.open_terrain?.status, 'unknown');
  assert.equal(geo.surface, undefined);
  // Neither a defaulted flag nor inferred coverage may close a 150 km gap.
  assert.equal(route(graph, 'S', 'T', 'connected'), null);
  assert.deepEqual(route(graph, 'S', 'T', 'connected', { trustInferredCoverage: true })?.edgeIds, ['geo']);
});
