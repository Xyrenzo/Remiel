import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import {
  buildGraph, NANO_KM_PER_KM, type CsrGraph, type GraphEdgeInput, type GraphId,
} from '../graph/index.ts';
import { kAlternatives, lexShortest, nearestOf } from './index.ts';

interface TestGraph {
  edges: GraphEdgeInput[];
  nodes: { id: number }[];
  source: number;
  target: number;
  order: (a: GraphId, b: GraphId) => number;
}

// The oracle compares Unicode code points independently of production ranking.
function ordinal(a: GraphId, b: GraphId): number {
  const x = [...String(a)];
  const y = [...String(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const delta = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (delta !== 0) return delta;
  }
  return x.length - y.length || Number(typeof a === 'string') - Number(typeof b === 'string');
}

const stringIds = [
  'e10', 'e2', 'e1', 'e01', 'E1', 'A', 'b', '9', '10', 'e100', 'e20', 'e11', 'e3', 'e21',
  'ä', 'Ж', '私', '🛣', '\uE000', '2', 'x3',
];
const numericIds = [10, 2, 1, 20, 4, 5, 6, 7, 8, 9, 12, 15, 16, 11, 17, 18, 19, 3, 13, 14, 21];
const graphArbitrary = fc.record({
  nodeCount: fc.integer({ min: 2, max: 7 }),
  idKind: fc.constantFrom('string', 'number', 'mixed'),
  lengths: fc.constantFrom([0, 0, 1, 2], [0.1, 0.2, 0.3, 0.5, 0.7, 1.1, 0.4], [1, 2, 3], [0, 0.125, 1, 2.5]),
}).chain(({ nodeCount, idKind, lengths }) => {
  const node = fc.integer({ min: 0, max: nodeCount - 1 });
  const attributes = fc.record({ from: node, to: node, len: fc.constantFrom(...lengths) });
  const ids = idKind === 'number' ? numericIds : idKind === 'mixed'
    ? stringIds.map((id, i) => i % 2 === 0 ? numericIds[i]! : id)
    : stringIds;
  return fc.record({
    source: node,
    target: node,
    ids: fc.shuffledSubarray<GraphId>(ids, { minLength: nodeCount, maxLength: Math.min(3 * nodeCount, ids.length) }),
  }).chain(({ source, target, ids }) =>
    fc.array(attributes, { minLength: ids.length, maxLength: ids.length }).map((values): TestGraph => ({
      source,
      target,
      nodes: Array.from({ length: nodeCount }, (_, id) => ({ id })),
      edges: ids.map((id, i) => ({ id, ...values[i]! })),
      order: idKind === 'number' ? (a, b) => Number(a) - Number(b) : ordinal,
    })));
});

function enumeratePaths({ edges, source, target, order }: TestGraph) {
  const paths: { length: bigint; ids: GraphId[] }[] = [];
  const visited = new Set([source]);
  const ids: GraphId[] = [];
  function visit(node: number, length: bigint): void {
    if (node === target) {
      paths.push({ length, ids: ids.slice() });
      return;
    }
    for (const edge of edges) {
      const next = Number(edge.to);
      if (edge.from !== node || visited.has(next)) continue;
      const [whole, fraction = ''] = String(edge.len).split('.');
      const fixed = BigInt(whole + fraction.padEnd(9, '0'));
      ids.push(edge.id);
      visited.add(next);
      visit(next, length + fixed);
      visited.delete(next);
      ids.pop();
    }
  }
  visit(source, 0n);
  paths.sort((a, b) => {
    if (a.length !== b.length) return a.length < b.length ? -1 : 1;
    for (let i = 0; i < Math.min(a.ids.length, b.ids.length); i++) {
      const comparison = order(a.ids[i]!, b.ids[i]!);
      if (comparison !== 0) return comparison;
    }
    return a.ids.length - b.ids.length;
  });
  return paths.map(path => ({ lengthNkm: Number(path.length), edgeIds: path.ids }));
}

const r3ModulePath = '../../../../research/r3-routing/lexsp.mjs';
const r3 = await import(r3ModulePath) as {
  buildGraph(edges: GraphEdgeInput[], order: TestGraph['order']): { nodeIdx: Map<number, number> };
  lexShortest(
    graph: { nodeIdx: Map<number, number> },
    from: number,
    to: number,
  ): { lenFixed: number; edges: number[] } | null;
};

function referencePath(input: TestGraph) {
  if (input.source === input.target) return { lengthNkm: 0, edgeIds: [] };
  const graph = r3.buildGraph(input.edges, input.order);
  const from = graph.nodeIdx.get(input.source);
  const to = graph.nodeIdx.get(input.target);
  if (from === undefined || to === undefined) return null;
  const path = r3.lexShortest(graph, from, to);
  return path && { lengthNkm: path.lenFixed, edgeIds: path.edges.map(index => input.edges[index]!.id) };
}

function assertShortest(input: TestGraph, transform = (graph: CsrGraph) => graph): void {
  const graph = transform(buildGraph(input.edges, { nodes: input.nodes }));
  const result = lexShortest(graph, input.source, input.target);
  const summary = result && { lengthNkm: result.lengthNkm, edgeIds: result.edgeIds };
  const expected = enumeratePaths(input)[0] ?? null;
  assert.deepEqual(summary, expected);
  assert.deepEqual(summary, referencePath(input));
}

test('competition router matches R3 and exhaustive simple paths on 15,000 generated graphs', () => {
  for (const seed of [1, 2, 3]) {
    fc.assert(fc.property(graphArbitrary, input => assertShortest(input)), { seed, numRuns: 5000 });
  }
});

test('the competition property rejects natural edge-ID order', t => {
  function naturalOrder(graph: CsrGraph): CsrGraph {
    return {
      ...graph,
      out: node => {
        const edges = Array.from(graph.out(node));
        return edges.sort((a, b) =>
          String(graph.edges[a]!.id).localeCompare(String(graph.edges[b]!.id), 'en', { numeric: true }) ||
          graph.edgeRank[a]! - graph.edgeRank[b]!);
      },
    };
  }
  const mutation = fc.check(fc.property(graphArbitrary, input => assertShortest(input, naturalOrder)),
    { seed: 1, numRuns: 5000 });
  assert.equal(mutation.failed, true);
  assert.ok(mutation.counterexample);
  t.diagnostic(`natural-order mutation rejected on generated case ${mutation.numRuns}`);
});

test('Yen matches exhaustive sorted loopless alternatives on 1,200 generated graphs', () => {
  fc.assert(fc.property(graphArbitrary, input => {
    const graph = buildGraph(input.edges, { nodes: input.nodes });
    const paths = kAlternatives(graph, input.source, input.target, 5);
    assert.deepEqual(paths.map(({ lengthNkm, edgeIds }) => ({ lengthNkm, edgeIds })),
      enumeratePaths(input).slice(0, 5));
  }), { seed: 45, numRuns: 1200 });
});

test('CSR keeps direction, fixed-point costs, geometry, and raw numeric ID kind', () => {
  const graph = buildGraph([
    { id: 10, from: 1, to: 2, len: 0.3, surface: 'gravel',
      geometry: { type: 'LineString', coordinates: [[51, 43, 2], [52, 44]] } },
    { id: 2, from: 1, to: 2, len: 0.3, surface: 'asphalt' },
    { id: 3, from: 3, to: 3, len: 0 },
  ], { nodes: [{ id: 4, coordinates: [49, 45] }] });
  assert.deepEqual(Array.from(graph.out(graph.nodeIndex(1)!)), [1, 0]);
  assert.deepEqual(graph.coordinateOf(1), [51, 43]);
  assert.deepEqual(graph.coordinateOf(2), [52, 44]);
  assert.deepEqual(graph.coordinateOf(4), [49, 45]);
  assert.equal(lexShortest(graph, 1, 2)?.time2, 0.6 * NANO_KM_PER_KM);
  assert.deepEqual(lexShortest(graph, 1, 2)?.edgeIds, [2]);
  assert.deepEqual(lexShortest(graph, 4, 4)?.edgeIds, []);
  assert.equal(lexShortest(graph, 2, 1), null);
  assert.equal(lexShortest(graph, '1', 2), null);
  assert.equal(lexShortest(graph, 5, 5), null);
});

test('nearest treats zero-distance candidate ties and route ties independently', () => {
  const graph = buildGraph([
    { id: 'e2', from: 'S', to: 'A', len: 1 },
    { id: 'e10', from: 'S', to: 'A', len: 1 },
    { id: 'zero', from: 'A', to: 'B', len: 0 },
    { id: 'far', from: 'S', to: 'C', len: 1.1 },
  ]);
  const candidate = { id: 2, node: 'B', label: 'chosen' };
  const result = nearestOf(graph, 'S', [
    { id: 10, node: 'A', label: 'same distance' },
    { id: 1, node: 'C', label: 'farther' },
    { id: 0, node: 'missing', label: 'missing' },
    candidate,
  ]);
  assert.equal(result?.candidate, candidate);
  assert.deepEqual(result?.route.edgeIds, ['e10', 'zero']);
  assert.equal(nearestOf(graph, 'S', [{ id: 'missing', node: 'missing' }]), null);
  assert.equal(nearestOf(graph, 'B', [{ id: 'not reached', node: 'A' }]), null);
});
