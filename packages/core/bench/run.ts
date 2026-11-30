import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus, platform, release, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { FeatureFlags } from '@remiel/contracts/features';
import {
  buildGraph, TIME2_PER_MINUTE, type Coordinate, type GraphEdgeInput, type GraphNodeInput, type Surface,
} from '../src/graph/index.ts';
import { fromRoadGraph } from '../src/graph/road.ts';
import { parseGraph } from '../src/parse/graph.ts';
import { bmsspDistances, createShortestPathBackend, lexShortest, reachable } from '../src/routing/index.ts';
import { dijkstra } from '../src/routing/search.ts';
import { admissibleScale, bidirectionalDistance, haversineKm, pointDistance } from './algorithms.ts';

const { values } = parseArgs({ options: {
  seed: { type: 'string', default: '20261129' },
  side: { type: 'string', default: '224' },
  samples: { type: 'string', default: '120' },
  warmup: { type: 'string', default: '20' },
  budget: { type: 'string', default: '60' },
  graph: { type: 'string' },
  'bmssp-samples': { type: 'string', default: '20' },
} });

function nonnegativeInteger(value: string, name: string, minimum = 0): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum) throw new RangeError(`Invalid --${name}: ${value}`);
  return number;
}

const seed = nonnegativeInteger(values.seed, 'seed');
const side = nonnegativeInteger(values.side, 'side', 2);
const samples = nonnegativeInteger(values.samples, 'samples', 1);
const warmup = nonnegativeInteger(values.warmup, 'warmup');
const budget = nonnegativeInteger(values.budget, 'budget');
const bmsspSamples = nonnegativeInteger(values['bmssp-samples'], 'bmssp-samples');

function generator(initialSeed: number): () => number {
  let state = initialSeed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let word = state;
    word = Math.imul(word ^ (word >>> 15), word | 1);
    word ^= word + Math.imul(word ^ (word >>> 7), word | 61);
    return ((word ^ (word >>> 14)) >>> 0) / 2 ** 32;
  };
}

function syntheticGrid(side: number, random: () => number) {
  const positions: Coordinate[] = Array.from({ length: side * side }, (_, i) => [
    51 + (i % side) * 0.017 + (random() - 0.5) * 0.004,
    43 + Math.floor(i / side) * 0.013 + (random() - 0.5) * 0.004,
  ]);
  const nodes: GraphNodeInput[] = positions.map((coordinates, id) => ({ id, coordinates }));
  const edges: GraphEdgeInput[] = [];
  const surfaces: Surface[] = ['asphalt', 'gravel', 'dirt', 'offroad'];
  function link(from: number, to: number): void {
    if (random() < 0.35) return;
    const start = positions[from]!;
    const end = positions[to]!;
    const len = Math.round(haversineKm(start, end) * (1 + 0.4 * random()) * 1000) / 1000;
    const surface = surfaces[Math.floor(random() * surfaces.length)]!;
    const oneWay = random() < 0.04;
    const forwards = !oneWay || random() < 0.5;
    if (forwards) edges.push({ id: edges.length, from, to, len, surface });
    if (!oneWay || !forwards) edges.push({ id: edges.length, from: to, to: from, len, surface });
  }
  for (let node = 0; node < positions.length; node++) {
    if (node % side + 1 < side) link(node, node + 1);
    if (node + side < positions.length) link(node, node + side);
  }
  return { nodes, edges };
}

/** Load a roads GeoJSON the way the product does: CORE's parser, then the CSR adapter. */
function readGraph(path: string) {
  const bytes = readFileSync(path);
  const road = parseGraph(JSON.parse(bytes.toString('utf8')));
  return { graph: fromRoadGraph(road), sha256: createHash('sha256').update(bytes).digest('hex') };
}

function synthetic() {
  const { nodes, edges } = syntheticGrid(side, generator(seed));
  return { graph: buildGraph(edges, { nodes }), sha256: undefined };
}

const start = performance.now();
const input = values.graph ? readGraph(resolve(values.graph)) : synthetic();
const { graph } = input;
const loadMs = performance.now() - start;
assert.ok(graph.nodeIds.length > 1, 'Need at least two nodes');
const startScale = performance.now();
const heuristicScale = admissibleScale(graph);
const heuristicPrepMs = performance.now() - startScale;
const features = JSON.parse(readFileSync(new URL('../../../config/features.json', import.meta.url), 'utf8')) as FeatureFlags;
const backend = createShortestPathBackend(features);

const randomQuery = generator(seed ^ 0x5f4a6c69);
const queries = Array.from({ length: warmup + samples }, () => {
  const source = Math.floor(randomQuery() * graph.nodeIds.length);
  const offset = 1 + Math.floor(randomQuery() * (graph.nodeIds.length - 1));
  return [source, (source + offset) % graph.nodeIds.length] as const;
});
const times = {
  dijkstra: [] as number[], bidirectional: [] as number[], astar: [] as number[],
  competitionPath: [] as number[], bounded: [] as number[],
};
let reachablePairs = 0;
let reachedNodes = 0;
let reachedIntervals = 0;

for (const [i, [source, target]] of queries.entries()) {
  const from = graph.nodeIds[source]!;
  const to = graph.nodeIds[target]!;
  const measured = i >= warmup;
  function time<K extends keyof typeof times, T>(name: K, run: () => T): T {
    const start = performance.now();
    const result = run();
    if (measured) times[name].push(performance.now() - start);
    return result;
  }
  const algorithms = [
    () => time('dijkstra', () => pointDistance(graph, source, target)),
    () => time('bidirectional', () => bidirectionalDistance(graph, source, target)),
    () => time('astar', () => pointDistance(graph, source, target, heuristicScale)),
    () => time('competitionPath', () => lexShortest(graph, from, to)?.lengthNkm ?? Infinity),
  ];
  const distances = algorithms.map((_, offset) => algorithms[(offset + i) % algorithms.length]!());
  assert.ok(distances.every(distance => distance === distances[0]), `Distance mismatch on pair ${from} → ${to}`);
  const reach = time('bounded', () => reachable(graph, { node: from }, budget, backend))!;
  if (measured) {
    reachablePairs += Number(distances[0] !== Infinity);
    reachedNodes += reach.reached_nodes.length;
    reachedIntervals += reach.edge_intervals.length;
  }
  if (i < Math.max(1, Math.min(warmup, 4))) {
    const allTimes = dijkstra({ graph, source, direction: 'forward', weights: graph.time2 });
    const expected = graph.nodeIds.filter((_, node) => allTimes[node]! <= budget * TIME2_PER_MINUTE);
    assert.deepEqual(new Set(reach.reached_nodes.map(node => node.id)), new Set(expected));
  }
}

// Full single-source distances by both implementations, alternating which runs first.
const sssp = { dijkstra: [] as number[], bmssp: [] as number[] };
for (let i = 0; i < bmsspSamples; i++) {
  const query = {
    graph, source: queries[i % queries.length]![0], direction: 'forward' as const, weights: graph.lengthNkm,
  };
  const results: Float64Array[] = [];
  for (const name of i % 2 === 0 ? ['dijkstra', 'bmssp'] as const : ['bmssp', 'dijkstra'] as const) {
    const begin = performance.now();
    results.push(name === 'dijkstra' ? dijkstra(query) : bmsspDistances(query));
    sssp[name].push(performance.now() - begin);
  }
  assert.deepEqual(results[0], results[1], `BMSSP mismatch from node index ${query.source}`);
}

function summarize(values: number[]) {
  const ordered = values.slice().sort((a, b) => a - b);
  function percentile(p: number) {
    const point = p * (ordered.length - 1);
    const lower = Math.floor(point);
    return ordered[lower]! + (ordered[Math.ceil(point)]! - ordered[lower]!) * (point - lower);
  }
  return {
    medianMs: percentile(0.5),
    iqrMs: percentile(0.75) - percentile(0.25),
    q1Ms: percentile(0.25),
    q3Ms: percentile(0.75),
  };
}

console.log(JSON.stringify({
  machine: {
    node: process.version, os: `${platform()} ${release()}`, cpu: cpus()[0]?.model,
    logicalCores: cpus().length, memoryGiB: totalmem() / 2 ** 30,
  },
  input: {
    graph: values.graph ? resolve(values.graph) : `seeded grid ${side}x${side}`,
    sha256: input.sha256,
    nodes: graph.nodeIds.length, directedEdges: graph.edges.length,
    seed, samples, warmup, budgetMinutes: budget, reachablePairs,
  },
  loadMs,
  heuristicScale,
  heuristicPrepMs,
  boundedBackend: backend.name,
  meanReachedNodes: reachedNodes / samples,
  meanReachedIntervals: reachedIntervals / samples,
  timings: Object.fromEntries(Object.entries(times).map(([name, times]) => [name, summarize(times)])),
  fullSssp: bmsspSamples === 0 ? undefined : {
    samples: bmsspSamples,
    note: 'bmssp includes building its CSR for each query',
    dijkstra: summarize(sssp.dijkstra),
    bmssp: summarize(sssp.bmssp),
  },
}, null, 2));
