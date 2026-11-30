import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from '@remiel/core';
import {
  OBSERVED_SOURCE, applyObservedLayer, buildObservedLayer, exportSamples, importSamples, mergeSamples, readingOf,
} from '../src/index.ts';
import type { ObservedEdgeInput, SignalSample } from '../src/index.ts';

const NOW = Date.parse('2026-11-30T06:00:00Z');
// At latitude 44 a 0.01 degree step of longitude is about 800 m.
const road: ObservedEdgeInput[] = [
  { id: '1_0_f', geometry: [[52, 44], [52.01, 44]] },
  { id: '1_0_r', geometry: [[52.01, 44], [52, 44]] },
];

const sample = (lon: number, patch: Partial<SignalSample> = {}): SignalSample => ({
  at: NOW - 60_000, lat: 44, lon, accuracyM: 10, signalLevel: 3, networkType: '4G', operator: 'Beeline', ...patch,
});
const silent = (lon: number, patch: Partial<SignalSample> = {}) =>
  sample(lon, { networkType: 'none', signalLevel: null, ...patch });

test('only a missing service counts as no signal; weak or unknown readings decide nothing', () => {
  assert.equal(readingOf(sample(52)), 'covered');
  assert.equal(readingOf(silent(52)), 'no_signal');
  assert.equal(readingOf(sample(52, { signalLevel: 0 })), 'unknown');
  assert.equal(readingOf(sample(52, { signalLevel: null })), 'unknown');
  assert.equal(readingOf(sample(52, { networkType: 'unknown' })), 'unknown');
});

test('both directions of a road get the observation with count and last seen time', () => {
  const layer = buildObservedLayer([sample(52.0025), sample(52.0075, { at: NOW - 1000 })], road, { now: NOW });
  assert.deepEqual(layer.edges.map(e => [e.edgeId, e.state, e.count, e.lastSeenAt]),
    [['1_0_f', 'covered', 2, NOW - 1000], ['1_0_r', 'covered', 2, NOW - 1000]]);
  assert.equal(layer.samples.used, 2);
});

test('one sample on a long edge does not decide the whole edge', () => {
  const long = [{ id: 'long', geometry: [[52, 44], [52.1, 44]] as [number, number][] }];
  const [edge] = buildObservedLayer([silent(52.05)], long, { now: NOW }).edges;
  assert.equal(edge!.state, 'unknown');
  assert.equal(edge!.noSignalCount, 1);
  assert.ok(edge!.noSignalFraction > 0 && edge!.noSignalFraction < 0.1);
});

test('a newer reading at the same place replaces an older one', () => {
  const old = [silent(52.0025, { at: NOW - 90_000 }), silent(52.0075, { at: NOW - 90_000 })];
  const fresh = [sample(52.0025), sample(52.0075)];
  assert.equal(buildObservedLayer(old, road, { now: NOW }).edges[0]!.state, 'no_signal');
  assert.equal(buildObservedLayer([...fresh, ...old], road, { now: NOW }).edges[0]!.state, 'covered');
});

test('input order does not change the layer', () => {
  const samples = [sample(52.0025, { at: NOW - 3 }), silent(52.0075, { at: NOW - 3 }), sample(52.005)];
  assert.deepEqual(buildObservedLayer([...samples].reverse(), road, { now: NOW }),
    buildObservedLayer(samples, road, { now: NOW }));
});

test('stale, inaccurate, distant, ambiguous and other-operator samples are counted and not used', () => {
  const edges = [...road, { id: 'parallel', geometry: [[52, 44.00005], [52.01, 44.00005]] as [number, number][] }];
  const layer = buildObservedLayer([
    sample(52.005, { at: NOW - 200 * 86_400_000 }),
    sample(52.005, { accuracyM: 500 }),
    sample(52.005, { lat: 44.01 }),
    sample(52.005, { operator: 'Kcell' }),
    sample(52.005),
  ], edges, { now: NOW, operator: 'beeline' });
  assert.deepEqual(layer.samples,
    { used: 0, otherOperator: 1, stale: 1, inaccurate: 1, unmatched: 1, ambiguous: 1 });
  assert.deepEqual(layer.edges, []);
});

test('export and import round-trip, skip invalid records and remove duplicates', () => {
  const samples = [sample(52.005), silent(52.007, { operator: null })];
  const text = exportSamples([...samples, samples[0]!], NOW);
  assert.deepEqual(importSamples(text), { samples: mergeSamples(samples), rejected: 0 });
  const doc = JSON.parse(text);
  doc.samples.push({ ...samples[0], lat: 95 }, { ...samples[0], networkType: 'wifi' }, null);
  assert.equal(importSamples(JSON.stringify(doc)).rejected, 3);
  assert.throws(() => importSamples('{"samples":[]}'), /Not a Remiel/);
  assert.throws(() => importSamples('nonsense'), /valid JSON/);
});

const graphDocument = {
  type: 'FeatureCollection',
  features: road.map((edge, i) => ({
    type: 'Feature', geometry: { type: 'LineString', coordinates: edge.geometry },
    properties: {
      id: edge.id, from: i ? 'b' : 'a', to: i ? 'a' : 'b', length_km: 0.8, surface: 'dirt', offroad: false,
      requires_4wd: false, no_coverage: true, sor: false, open_terrain: false, restricted: false, provenance_ref: 0,
    },
  })),
  provenance_profiles: [{
    surface: { status: 'observed' }, coverage: { status: 'inferred', value: 'outside_model' },
    no_coverage: { status: 'inferred', confidence: 'low', source: 'model', method: 'buffers' },
  }],
};

test('the override marks decided edges as observed and leaves the input graph untouched', () => {
  const graph = parse.parseGraph(graphDocument);
  const before = graph.fingerprint;
  const layer = buildObservedLayer([sample(52.0025), sample(52.0075)], road.slice(0, 1), { now: NOW });
  const observed = applyObservedLayer(graph, layer);
  const edge = observed.edgeById.get('1_0_f')!;
  assert.equal(edge.no_coverage, false);
  const provenance = edge.extra.provenance as Record<string, { status: string; source?: string }>;
  assert.equal(provenance.no_coverage!.status, 'observed');
  assert.equal(provenance.no_coverage!.source, OBSERVED_SOURCE);
  assert.equal(provenance.surface!.status, 'observed');
  assert.equal(provenance.coverage, undefined);
  assert.equal(observed.edgeById.get('1_0_r'), graph.edgeById.get('1_0_r'));
  assert.equal(graph.edgeById.get('1_0_f')!.no_coverage, true);
  assert.equal(graph.fingerprint, before);
  assert.notEqual(observed.fingerprint, before);
  assert.equal(applyObservedLayer(graph, { ...layer, edges: [] }), graph);
});

test('the competition CLI and the core never import the observed layer', async () => {
  for (const root of ['../../../apps/cli/src/', '../../core/src/']) {
    const url = new URL(root, import.meta.url);
    for (const name of await readdir(url, { recursive: true })) {
      if (!name.endsWith('.ts')) continue;
      const source = await readFile(new URL(name.replaceAll('\\', '/'), url), 'utf8');
      assert.ok(!source.includes('@remiel/coverage') && !source.includes('packages/coverage'), name);
    }
  }
});
