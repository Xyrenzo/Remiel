import assert from 'node:assert/strict';
import { test } from 'node:test';
import { routeAlternatives } from '../counterfactual/index.ts';
import { buildEvaluation } from '../model/index.ts';
import { parseGraph, parseTrip } from '../parse/index.ts';
import { t001Raw } from '../risk/fixtures.ts';
import { createNavigationRouter, graphRouter, type RoutingMode } from './index.ts';

const roadEdge = (id: string, from: string, to: string, osm_way_id: number, length_km = 1) =>
  ({ id, from, to, osm_way_id, length_km, surface: 'asphalt', no_coverage: false });
const relation = (restriction: string, from: number, via: string | number, to: number) => ({
  tags: { restriction, type: 'restriction' },
  members: [
    { role: 'from', type: 'w', ref: from },
    { role: 'via', type: typeof via === 'number' ? 'w' : 'n', ref: via },
    { role: 'to', type: 'w', ref: to },
  ],
});
const modes: RoutingMode[] = ['shortest', 'fastest', 'safest', 'connected', 'comfort', 'fuel-efficient'];

test('only and no turns constrain the matched approach in all navigation modes and Yen alternatives', () => {
  const road = parseGraph({ edges: [
    roadEdge('s-x', 'S', 'X', 1), roadEdge('q-x', 'Q', 'X', 3), roadEdge('x-t', 'X', 'T', 2),
    roadEdge('x-y', 'X', 'Y', 4), roadEdge('y-t', 'Y', 'T', 5),
    roadEdge('y-a', 'Y', 'A', 6), roadEdge('a-t', 'A', 'T', 7),
  ] });
  for (const row of [relation('no_left_turn', 1, 'X', 2), relation('only_right_turn', 1, 'X', 4)]) {
    const turnRestrictions = { restrictions: [row] };
    const off = createNavigationRouter(road, { turnRestrictions });
    const nav = createNavigationRouter(road, { applyTurnRestrictions: true, turnRestrictions });
    assert.deepEqual(nav.turns, { applied: 1, unmapped: 0, unsupported: 0 });
    for (const mode of modes) {
      assert.deepEqual(off.route('S', 'T', mode)?.edgeIds, ['s-x', 'x-t'], mode);
      assert.deepEqual(nav.route('S', 'T', mode)?.edgeIds, ['s-x', 'x-y', 'y-t'], mode);
      assert.deepEqual(nav.route('S', 'X', mode)?.edgeIds, ['s-x'], mode);
      assert.deepEqual(nav.route('X', 'T', mode)?.edgeIds, ['x-t'], mode);
      assert.deepEqual(nav.route('Q', 'T', mode)?.edgeIds, ['q-x', 'x-t'], mode);
    }
    assert.deepEqual(nav.alternatives('S', 'T', 3).map(path => path.edgeIds), [
      ['s-x', 'x-y', 'y-t'], ['s-x', 'x-y', 'y-a', 'a-t'],
    ]);
    assert.deepEqual(nav.alternatives('S', 'X', 3).map(path => path.edgeIds), [['s-x']]);
    assert.deepEqual(graphRouter.lexShortest(road, 'S', 'T'), { ok: true, edges: [0, 2], length_nkm: 2e9 });
  }
});

test('same-way no-U-turn blocks the reverse segment and leaves forward travel legal', () => {
  const road = parseGraph({ edges: [
    roadEdge('s-x', 'S', 'X', 1), roadEdge('x-s', 'X', 'S', 1), roadEdge('x-t', 'X', 'T', 1),
  ] });
  const nav = createNavigationRouter(road, {
    applyTurnRestrictions: true, turnRestrictions: { restrictions: [relation('no_u_turn', 1, 'X', 1)] },
  });
  assert.equal(nav.route('X', 'S', 'shortest', {}, [0]), null);
  assert.deepEqual(nav.route('X', 'T', 'shortest', {}, [0])?.edgeIds, ['x-t']);
});

test('via-way restrictions track the whole approach across waypoints', () => {
  const road = parseGraph({ edges: [
    roadEdge('s-a', 'S', 'A', 1), roadEdge('a-b', 'A', 'B', 2), roadEdge('b-x', 'B', 'X', 2),
    roadEdge('x-t', 'X', 'T', 3), roadEdge('x-y', 'X', 'Y', 4), roadEdge('y-t', 'Y', 'T', 5),
  ] });
  const nav = createNavigationRouter(road, { applyTurnRestrictions: true, turnRestrictions: { restrictions: [
    relation('no_u_turn', 1, 2, 3),
    relation('no_right_turn', 10, 'X', 3),
    { ...relation('only_right_turn', 1, 'A', 2), tags: { restriction: 'only_right_turn', except: 'bus' } },
  ] } });
  assert.deepEqual(nav.turns, { applied: 1, unmapped: 1, unsupported: 1 });
  assert.deepEqual(nav.route('A', 'T', 'shortest')?.edgeIds, ['a-b', 'b-x', 'x-t']);
  assert.deepEqual(nav.route('S', 'T', 'shortest')?.edgeIds, ['s-a', 'a-b', 'b-x', 'x-y', 'y-t']);
  const parsed = parseTrip({
    ...t001Raw(), days: [{ day: 1, start_at: '2026-11-28T14:00:00+05:00', nodes: ['S', 'B', 'X', 'T'] }],
  }, 'T-001');
  const baseline = buildEvaluation(parsed, road);
  const router = routeAlternatives(road, baseline, 1, nav)[0]!.router!;
  const result = buildEvaluation(parsed, road, { router });
  assert.ok(result.edges.known);
  assert.deepEqual(result.edges.value.map(edge => edge.edge_id), ['s-a', 'a-b', 'b-x', 'x-y', 'y-t']);
});
