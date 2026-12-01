// Search zone, fix age under clock skew, traveller view, open-alert durability and the client wire.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { PSP_MAX_ZONE_INTERVALS } from '@remiel/contracts/psp';
import type {
  PspDispatcherFeed, PspLastConfirmedFix, PspPing, PspPlan, PspRegisterRequest, PspTripView, PspZoneMap,
} from '@remiel/contracts/psp';
import type { AgentOutboxItem } from '@remiel/contracts/psp-agent';
import { buildGraph } from '@remiel/core/graph';
import type { GraphEdgeInput } from '@remiel/core/graph';
import { decodePspResponse, preparePspRequest } from '@remiel/predict/psp-client';
import { graphReachability, loadGraphReachability } from './graph-reachability.ts';
import { createPspServer } from './http.ts';
import { hashPin, PspService } from './service.ts';
import { syntheticReachability } from './zone.ts';
import type { ReachabilityResult } from './zone.ts';

const START = Date.UTC(2026, 10, 29, 8);
const PIN = '0427';
const HOUR = 3_600_000;

function fixAt(lon: number, lat: number): PspLastConfirmedFix {
  return {
    lat, lon, accuracy_m: 10, source: 'device_gps', status: 'observed', seq: 1, device_time_ms: START, received_at_ms: START,
  };
}

function setup(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'remiel-psp-reliability-'));
  const options = {
    dbPath: join(folder, 'server.sqlite'),
    secret: randomBytes(32).toString('hex'),
    operatorToken: randomBytes(32).toString('hex'),
    completedRetentionSeconds: 7 * 86_400,
    alertRetentionSeconds: 30 * 86_400,
    defaultGraceSeconds: 3_600,
    reachable: syntheticReachability,
  };
  const clock = { now: START };
  const services: PspService[] = [];
  const cleanups: (() => Promise<void> | void)[] = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    for (const service of services) {
      try { service.close(); } catch { /* already closed by the test */ }
    }
    rmSync(folder, { recursive: true, force: true });
  });
  function open() {
    const service = new PspService({ ...options, now: () => clock.now });
    services.push(service);
    return service;
  }
  return { options, clock, open, cleanups };
}

function registration(service: PspService, etaOffsetS = 60): PspRegisterRequest {
  const { policy_version, completed_retention_s, alert_retention_s } = service.policy();
  const trip_id = randomUUID();
  return {
    trip_id, registration_nonce: randomBytes(32).toString('hex'),
    plan: { synthetic: true, edge_ids: ['fixture:edge'] }, eta_offset_s: etaOffsetS,
    contacts: ['test:alfa'], pin_hash: hashPin(trip_id, PIN),
    consent: { accepted: true, policy_version, completed_retention_s, alert_retention_s },
  };
}

function ping(seq: number, deviceTimeMs: number, lat: number): PspPing {
  return { seq, device_time_ms: deviceTimeMs, fix: { lat, lon: 0, accuracy_m: 12 } };
}

test('GRAPH reachability: budget grows with time, direction and surface speeds are respected', () => {
  const line = (a: number[], b: number[]) => ({ type: 'LineString' as const, coordinates: [a, b] });
  const edges: GraphEdgeInput[] = [
    { id: 'in', from: 'a', to: 'b', len: 1, surface: 'asphalt', geometry: line([0, 0], [0, 0.009]) },
    { id: 'fast', from: 'b', to: 'c', len: 100, surface: 'asphalt', geometry: line([0, 0.009], [0, 0.9]) },
    { id: 'slow', from: 'b', to: 'd', len: 100, surface: 'dirt', geometry: line([0, 0.009], [0.9, 0.009]) },
    { id: 'oneway-into-b', from: 'e', to: 'b', len: 10, surface: 'asphalt', geometry: line([-0.09, 0.009], [0, 0.009]) },
  ];
  const zone = graphReachability(buildGraph(edges), { source: 'test:branching', synthetic: true });
  const plan: PspPlan = { synthetic: true, edge_ids: ['in', 'fast'] };
  const at = (seconds: number) => zone(fixAt(0, 0), seconds, plan) as ReachabilityResult;
  const reached = (result: ReachabilityResult, id: string) =>
    result.intervals.filter(i => i.edge_id === id).reduce((sum, i) => sum + i.to_m - i.from_m, 0);

  const half = at(1_800);
  assert.equal(half.method, 'time_bounded_dijkstra');
  assert.equal(reached(half, 'in'), 1_000);
  // 1 km of asphalt takes 1 min, leaving 29 min: 29 km at 60 km/h and 14.5 km at 30 km/h.
  assert.ok(Math.abs(reached(half, 'fast') - 29_000) < 1, String(reached(half, 'fast')));
  assert.ok(Math.abs(reached(half, 'slow') - 14_500) < 1, String(reached(half, 'slow')));
  assert.equal(reached(half, 'oneway-into-b'), 0);
  assert.equal(half.intervals.find(i => i.edge_id === 'fast')?.on_planned_route, true);
  assert.equal(half.intervals.find(i => i.edge_id === 'slow')?.on_planned_route, false);
  assert.equal(half.offgraph_radius_m, 7_500);
  assert.equal(half.intervals_truncated, false);
  assert.ok(at(3_600).total_km > half.total_km);
  // The zone describes road intervals and never offers a single "current position".
  assert.equal('lat' in half || 'lon' in half, false);

  assert.equal(zone(fixAt(10, 10), 60, plan), 'fix_outside_graph');
  assert.equal(zone(fixAt(0, 0), 60, { synthetic: false, edge_ids: ['in'] }), 'graph_unavailable');
});

test('GRAPH reachability: a long zone is truncated honestly, route and soonest edges first', () => {
  const count = PSP_MAX_ZONE_INTERVALS + 50;
  const edges: GraphEdgeInput[] = Array.from({ length: count }, (_, i) => ({
    id: `e${i}`, from: i, to: i + 1, len: 0.01, surface: 'asphalt',
    geometry: { type: 'LineString', coordinates: [[0, i * 0.00009], [0, (i + 1) * 0.00009]] },
  }));
  const zone = graphReachability(buildGraph(edges), { source: 'test:chain', synthetic: false });
  const last = `e${count - 1}`;
  const result = zone(fixAt(0, 0), 86_400, { synthetic: false, edge_ids: [last] }) as ReachabilityResult;
  assert.equal(result.intervals.length, PSP_MAX_ZONE_INTERVALS);
  assert.equal(result.intervals_total, count);
  assert.equal(result.intervals_truncated, true);
  assert.ok(Math.abs(result.total_km - count * 0.01) < 1e-6);
  const listed = new Set(result.intervals.map(i => i.edge_id));
  assert.ok(listed.has(last), 'the planned route survives truncation');
  assert.ok(listed.has('e0') && !listed.has(`e${count - 2}`), 'the latest-reached edges are dropped first');
});

test('the committed synthetic graph loads in GeoJSON form and stays labelled synthetic', () => {
  const path = fileURLToPath(new URL('../../../data/trips_graphs/synthetic.geojson', import.meta.url));
  const { reachability, info } = loadGraphReachability(path);
  assert.equal(info.synthetic, true);
  assert.ok(info.edges > 0);
  const result = reachability(fixAt(51.6, 43.4), HOUR / 1_000, { synthetic: true, edge_ids: ['S01-e1'] }) as ReachabilityResult;
  assert.equal(result.synthetic, true);
  const first = result.intervals.find(i => i.edge_id === 'S01-e1');
  assert.ok(first && Math.abs(first.to_m - 60_000) < 1, JSON.stringify(first));
});

for (const [name, skew] of [['ahead', 2 * HOUR], ['behind', -5 * HOUR]] as const) {
  test(`device clock ${name}: a fix replayed after reconnection keeps its age in the zone`, t => {
    const { clock, open } = setup(t);
    const service = open();
    const input = registration(service, 3 * 3_600);
    const { ack } = service.register(input);
    const send = (...pings: PspPing[]) => service.pings({ trip_id: input.trip_id, pings }, ack.token);
    const view = () => service.status(input.trip_id, ack.token);

    send(ping(1, clock.now + skew, 0)); // Live delivery calibrates the offset.
    assert.equal(view().predicted_zone, null, 'there is no zone without an alert');
    // Recorded 10 min into the trip while offline, delivered after the alert.
    const recordedAt = START + 600_000;
    clock.now = ack.alert_at_ms + 1;
    service.watchdog();
    assert.equal(view().state, 'ALERT_ACTIVE');
    clock.now += 1_000;
    assert.equal(send(ping(2, recordedAt + skew, 0.0002)).state, 'RECOVERY_PENDING');
    const after = view();
    assert.equal(after.last_confirmed_fix?.seq, 2);
    assert.equal(after.last_confirmed_fix?.device_time_ms, recordedAt + skew, 'the observed fix is stored as sent');
    assert.equal(after.last_confirmed_fix?.received_at_ms, clock.now);
    assert.equal(after.predicted_zone?.elapsed_s, (clock.now - recordedAt) / 1000);
    assert.equal(after.predicted_zone?.status, 'inferred');
    assert.equal(after.alert_state, 'NOTIFIED');
  });
}

test('a device clock set far back cannot age a fix beyond the registration', t => {
  const { clock, open } = setup(t);
  const service = open();
  const input = registration(service);
  const { ack } = service.register(input);
  service.pings({ trip_id: input.trip_id, pings: [ping(1, clock.now, 0)] }, ack.token);
  clock.now += 60_000;
  service.pings({ trip_id: input.trip_id, pings: [ping(2, 0, 0.0001)] }, ack.token);
  clock.now = ack.alert_at_ms;
  service.watchdog();
  assert.equal(service.status(input.trip_id, ack.token).predicted_zone?.elapsed_s, (ack.alert_at_ms - START) / 1000);
});

test('an unresolved alert survives restarts and days of silence; only the zone is recomputed', t => {
  const { options, clock, open } = setup(t);
  let service = open();
  const input = registration(service);
  const { ack } = service.register(input);
  const { trip_id } = input;
  service.pings({ trip_id, pings: [ping(1, START, 0)] }, ack.token);
  clock.now = ack.alert_at_ms;
  service.watchdog();
  const raised = service.status(trip_id, ack.token) as PspTripView;
  const deliveries = service.feed(options.operatorToken).deliveries.length;
  assert.equal(raised.state, 'ALERT_ACTIVE');
  assert.equal(deliveries, 2);

  clock.now += 6 * 60_000;
  service.watchdog();
  const refreshed = service.status(trip_id, ack.token);
  assert.equal(refreshed.predicted_zone?.generated_at_ms, clock.now);
  assert.ok(refreshed.predicted_zone!.elapsed_s > raised.predicted_zone!.elapsed_s);
  assert.ok(refreshed.predicted_zone!.offgraph_radius_m > raised.predicted_zone!.offgraph_radius_m);
  assert.deepEqual(refreshed.last_confirmed_fix, raised.last_confirmed_fix, 'recomputing never moves the observed fix');
  assert.equal(service.feed(options.operatorToken).deliveries.length, deliveries, 'a recomputed zone notifies nobody');

  service.close();
  clock.now += 10 * 86_400_000;
  service = open();
  service.watchdog(true);
  for (const kind of ['arrived', 'cancel'] as const) {
    assert.throws(() => service.command(trip_id, ack.token, kind, { request_id: randomUUID() }), { status: 409 });
  }
  const dashboard = service.feed(options.operatorToken);
  assert.equal(dashboard.alerts.length, 1);
  assert.equal(dashboard.alerts[0]!.alert_id, raised.alert_id);
  assert.equal(dashboard.alerts[0]!.closed_at_ms, null);
  assert.equal(dashboard.alerts[0]!.confirmed, false);
  assert.equal(dashboard.deliveries.length, deliveries, 'a restart does not redeliver');
});

test('force-killing the server with an open alert keeps the alert, its zone and the delivery ledger', async t => {
  const { options, clock, open, cleanups } = setup(t);
  const child = fork(fileURLToPath(new URL('./test-support/server-process.ts', import.meta.url)),
    [options.dbPath, options.secret, options.operatorToken, String(START)],
    { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const kill = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  };
  cleanups.push(kill);
  const [{ port }] = await once(child, 'message', { signal: AbortSignal.timeout(5_000) }) as [{ port: number }];
  const call = async <T>(path: string, token?: string, body?: unknown): Promise<T> => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      signal: AbortSignal.timeout(3_000),
    });
    assert.ok(response.ok, `${path} ${response.status}`);
    return await response.json() as T;
  };
  const probe = open();
  const input = registration(probe);
  probe.close();
  const { token, alert_at_ms } = await call<{ token: string; alert_at_ms: number }>('/trips', undefined, input);
  await call(`/trips/${input.trip_id}/pings`, token, { trip_id: input.trip_id, pings: [ping(1, START, 0)] });
  child.send(alert_at_ms);
  let before = await call<PspDispatcherFeed>('/dispatcher/feed', options.operatorToken);
  for (let attempt = 0; before.alerts.length === 0 && attempt < 100; attempt++) {
    await delay(20);
    before = await call<PspDispatcherFeed>('/dispatcher/feed', options.operatorToken);
  }
  assert.equal(before.alerts.length, 1);
  await kill();

  clock.now = alert_at_ms;
  const restarted = open();
  restarted.watchdog(true);
  const after = restarted.feed(options.operatorToken);
  assert.deepEqual(after.alerts, before.alerts);
  assert.deepEqual(after.deliveries, before.deliveries);
});

test('PREDICT wire encoder and decoder work against this server, including SOS and operator close', async t => {
  const { options, open, cleanups } = setup(t);
  const service = open();
  const server = createPspServer(service, 10_000);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(() => new Promise<void>(resolve => { server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const input = registration(service);
  const { ack } = service.register(input);
  const { trip_id } = input;

  async function exchange(request: Parameters<typeof preparePspRequest>[0]['request'], stored: AgentOutboxItem[]) {
    const effect = { kind: 'http.send' as const, request_id: 1, trip_id, token: ack.token, request };
    const prepared = preparePspRequest(effect, stored);
    const response = await fetch(origin + prepared.http.path, {
      method: prepared.http.method, headers: prepared.http.headers,
      body: prepared.http.body ? JSON.stringify(prepared.http.body) : undefined,
    });
    return decodePspResponse(effect, prepared, { status: response.status, body: await response.json() });
  }
  async function control(control_id: number, kind: 'manual_sos' | 'need_help') {
    return exchange({ kind: 'control', control_id },
      [{ kind: 'control', trip_id, control_id, request_uuid: randomUUID(), command: { kind } }]);
  }

  const sos = await control(1, 'manual_sos');
  assert.equal(sos.kind, 'control_acked', JSON.stringify(sos));
  // A ping after the alert moves the trip to recovery, where need_help is available.
  service.pings({ trip_id, pings: [ping(1, START, 0)] }, ack.token);
  const help = await control(2, 'need_help');
  assert.equal(help.kind, 'control_acked', JSON.stringify(help));

  service.command(trip_id, options.operatorToken, 'operator_close', { request_id: randomUUID(), reason: 'Проверка в симуляторе' });
  const status = await exchange({ kind: 'status' }, []);
  assert.equal(status.kind, 'status', JSON.stringify(status));
  assert.deepEqual(status.kind === 'status' && status.snapshot.closure,
    { kind: 'operator_close', reason: 'Проверка в симуляторе' });
});

test('dispatcher zone map: operator only, an alert required, the fix, plan and ranked zone as separate features', async t => {
  const { options, open, cleanups, clock } = setup(t);
  const service = open();
  const server = createPspServer(service, 10_000);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(() => new Promise<void>(resolve => { server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, token?: string) => fetch(origin + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const input = registration(service, 3_600);
  const { ack } = service.register(input);
  const path = `/dispatcher/trips/${input.trip_id}/zone`;
  assert.equal((await get(path, options.operatorToken)).status, 404, 'no alert yet');
  service.pings({ trip_id: input.trip_id, pings: [ping(1, START, 0.0045)] }, ack.token);
  clock.now = START + 30 * 60_000;
  service.command(input.trip_id, ack.token, 'manual_sos', { request_id: randomUUID() } as never);
  assert.equal((await get(path)).status, 401);
  assert.equal((await get(path, ack.token)).status, 401, 'the traveller token is not an operator token');
  const response = await get(path, options.operatorToken);
  assert.equal(response.status, 200);
  const map = await response.json() as PspZoneMap;
  const roles = map.features.map(feature => feature.properties.role).sort();
  assert.deepEqual(roles, ['fix', 'plan', 'plan_end', 'plan_end', 'zone']);
  const zone = map.features.find(feature => feature.properties.role === 'zone')!;
  assert.equal(zone.properties.role === 'zone' && zone.properties.priority, 1);
  // The fix is drawn where the phone said it was; the zone starts there and runs north along the fixture edge.
  const fix = map.features.find(feature => feature.properties.role === 'fix')!;
  assert.deepEqual(fix.geometry.coordinates, [0, 0.0045]);
  assert.ok(map.bbox && map.bbox[1] <= 0.0045 && map.bbox[3] >= 0.0045);
});
