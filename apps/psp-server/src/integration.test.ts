import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type {
  PspCommandAck, PspDispatcherFeed, PspErrorResponse, PspPing, PspPingBatchAck, PspPolicy, PspRegisterAck,
  PspRegisterRequest, PspTripStatus,
} from '@remiel/contracts/psp';
import { createPspServer } from './http.ts';
import { hashPin, PspService } from './service.ts';
import { syntheticReachability } from './zone.ts';

const START = Date.UTC(2026, 10, 29, 8);
const PIN = '0427';

function setup(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'remiel-psp-test-'));
  const dbPath = join(folder, 'server.sqlite');
  const options = {
    dbPath,
    secret: randomBytes(32).toString('hex'),
    operatorToken: randomBytes(32).toString('hex'),
    completedRetentionSeconds: 7 * 86_400,
    alertRetentionSeconds: 30 * 86_400,
    defaultGraceSeconds: 3_600,
    reachable: syntheticReachability,
  };
  const clock = { now: START };
  const closes: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const close of closes.reverse()) await close();
    rmSync(folder, { recursive: true, force: true });
  });
  async function open() {
    const service = new PspService({ ...options, now: () => clock.now });
    const server = createPspServer(service, 10, (message: string) => assert.fail(message));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = originOf(server);
    let closed = false;
    async function close() {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      service.close();
    }
    closes.push(close);
    return { origin, close };
  }
  async function processServer() {
    const child = fork(fileURLToPath(new URL('./test-support/server-process.ts', import.meta.url)),
      [dbPath, options.secret, options.operatorToken, String(clock.now)], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    closes.push(() => kill(child));
    const [message] = await once(child, 'message', { signal: AbortSignal.timeout(5_000) }) as [{ port: number }];
    return { origin: 'http://127.0.0.1:' + message.port, child };
  }
  function read<T>(sql: string, ...params: string[]): T {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return db.prepare(sql).get(...params) as T;
    } finally {
      db.close();
    }
  }
  return { options, clock, folder, open, processServer, read };
}

function originOf(server: Server): string {
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) });
  child.kill('SIGKILL');
  await exited;
}

async function eventually(check: () => boolean): Promise<void> {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > 2_000) assert.fail('Watchdog did not persist the expected state');
    await delay(15);
  }
}

async function request<T>(origin: string, path: string, status: number, token?: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(3_000),
  });
  const output = await response.json();
  assert.equal(response.status, status, JSON.stringify(output));
  return output as T;
}

async function registrationFor(origin: string, eta_offset_s = 60): Promise<PspRegisterRequest> {
  const { policy_version, completed_retention_s, alert_retention_s } = await request<PspPolicy>(origin, '/policy', 200);
  const trip_id = randomUUID();
  return {
    trip_id, registration_nonce: randomBytes(32).toString('hex'),
    plan: { synthetic: true, edge_ids: ['fixture:edge'] }, eta_offset_s,
    contacts: ['test:alfa', 'test:bravo'], pin_hash: hashPin(trip_id, PIN),
    consent: { accepted: true, policy_version, completed_retention_s, alert_retention_s },
  };
}

function feed(origin: string, token: string): Promise<PspDispatcherFeed> {
  return request(origin, '/dispatcher/feed', 200, token);
}

// Durable outbox standing in for the handset transport. A new instance recovers both the
// credentials and sent-but-unacknowledged packets from the SQLite file.
class ReplayClient {
  private readonly db: DatabaseSync;

  constructor(path: string, ack?: PspRegisterAck) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS client(trip_id TEXT, token TEXT, seq INTEGER);
      CREATE TABLE IF NOT EXISTS outbox(seq INTEGER PRIMARY KEY, ping TEXT);
    `);
    if (ack) this.db.prepare('INSERT INTO client VALUES (?, ?, 0)').run(ack.trip_id, ack.token);
  }

  queue(deviceTimeMs: number, lat: number, speedKmh = 0): number {
    this.db.exec('BEGIN IMMEDIATE');
    const { seq } = this.db.prepare('UPDATE client SET seq = seq + 1 RETURNING seq').get() as { seq: number };
    const ping: PspPing = { seq, device_time_ms: deviceTimeMs, fix: { lat, lon: 0, accuracy_m: 12, speed_kmh: speedKmh } };
    this.db.prepare('INSERT INTO outbox VALUES (?, ?)').run(seq, JSON.stringify(ping));
    this.db.exec('COMMIT');
    return seq;
  }

  async send(origin: string, sequence: number[], consumeAck = true): Promise<PspPingBatchAck> {
    const { trip_id, token } = this.db.prepare('SELECT trip_id, token FROM client').get() as { trip_id: string; token: string };
    const pings = sequence.map(seq => JSON.parse(String(this.db.prepare('SELECT ping FROM outbox WHERE seq = ?').get(seq)?.ping)) as PspPing);
    const ack = await request<PspPingBatchAck>(origin, `/trips/${trip_id}/pings`, 200, token, { trip_id, pings });
    if (consumeAck) {
      for (const { seq } of ack.results) this.db.prepare('DELETE FROM outbox WHERE seq = ?').run(seq);
    }
    return ack;
  }

  pending(): number {
    return Number(this.db.prepare('SELECT count(*) AS n FROM outbox').get()?.n);
  }

  close(): void {
    this.db.close();
  }
}

test('offline watchdog, simulator deliveries, outbox restart, redelivery and PIN-only confirmation', async t => {
  const { options, clock, folder, open, read } = setup(t);
  const { origin } = await open();
  const input = await registrationFor(origin);
  const { trip_id } = input;
  const path = '/trips/' + trip_id;
  const registration = await request<PspRegisterAck>(origin, '/trips', 201, undefined, input);
  const { token, check_in_at_ms, alert_at_ms } = registration;
  assert.equal(registration.state, 'ARMED');
  assert.equal(registration.grace_s, 3600);
  assert.equal(check_in_at_ms, START + 60_000);
  assert.equal(alert_at_ms, check_in_at_ms + 3_600_000);
  assert.equal(read<{ journal_mode: string }>('PRAGMA journal_mode').journal_mode, 'wal');
  const clientPath = join(folder, 'client.sqlite');
  const handset = new ReplayClient(clientPath, registration);
  try {
    assert.equal(handset.queue(START + 7_200_000, 0), 1); // Client clock is two hours ahead.
    assert.equal((await handset.send(origin, [1], false)).state, 'TRACKING'); // ACK was lost.
    clock.now = check_in_at_ms;
    await eventually(() => read<{ state: string }>("SELECT json_extract(data,'$.state') AS state FROM trips").state === 'OVERDUE');
    assert.equal(read<{ alerts: number }>('SELECT count(alert_id) AS alerts FROM trips').alerts, 0);
    assert.equal(handset.queue(START + 7_210_000, 0.0001), 2);
    assert.equal(handset.queue(START + 7_205_000, 0.0002, 65), 3); // Reversed device timestamps.
    clock.now = alert_at_ms;
    await eventually(() => read<{ n: number }>('SELECT count(delivered_at_ms) AS n FROM simulator_deliveries').n === 3);
  } finally {
    handset.close();
  }

  const before = await feed(origin, options.operatorToken);
  const alerted = before.alerts[0]!;
  assert.equal(alerted.trip_state, 'ALERT_ACTIVE');
  assert.equal(alerted.state, 'NOTIFIED');
  assert.equal(alerted.confirmed, false);
  assert.equal(alerted.last_confirmed_fix?.seq, 1);
  assert.equal(alerted.last_confirmed_fix?.device_time_ms, START + 7_200_000);
  assert.equal(alerted.predicted_zone?.status, 'inferred');
  assert.equal(alerted.predicted_zone?.confidence, null);
  assert.deepEqual(alerted.predicted_zone?.intervals,
    [{ edge_id: 'fixture:edge', from_m: 0, to_m: 5_000, on_planned_route: true, priority: 1, reach_min: 0 }]);
  assert.equal(alerted.predicted_zone?.elapsed_s, (alert_at_ms - START) / 1000);
  assert.equal('lat' in alerted.predicted_zone!, false);
  assert.equal(before.deliveries.length, 3);

  const restarted = new ReplayClient(clientPath);
  try {
    assert.equal(restarted.pending(), 3);
    clock.now += 1_000;
    const duplicate = await restarted.send(origin, [1], false);
    assert.equal(duplicate.state, 'ALERT_ACTIVE');
    assert.equal((await feed(origin, options.operatorToken)).alerts[0]!.last_contact_at_ms, START);
    const recovered = await restarted.send(origin, [3, 1, 3], false);
    assert.equal(recovered.state, 'RECOVERY_PENDING');
    assert.equal(recovered.acked_up_to, 1);
    assert.deepEqual(recovered.results.map(r => r.status), ['accepted', 'duplicate', 'duplicate']);
    clock.now += 1_000;
    const acked = await restarted.send(origin, [3, 1, 2]);
    assert.equal(acked.acked_up_to, 3);
    assert.equal(restarted.pending(), 0);
    assert.equal(restarted.queue(START + 7_210_001, 0.0003), 4);
  } finally {
    restarted.close();
  }
  const recovery = await feed(origin, options.operatorToken);
  assert.equal(recovery.alerts[0]!.last_confirmed_fix?.seq, 3);
  assert.equal(recovery.alerts[0]!.last_confirmed_fix?.lat, 0.0002);
  assert.equal(recovery.alerts[0]!.closed_at_ms, null);
  assert.equal(recovery.deliveries.filter(d => d.kind === 'connection_restored').length, 3);
  assert.equal(recovery.deliveries.find(d => d.kind === 'alert_raised')?.alert.last_confirmed_fix?.seq, 1);
  assert.equal(recovery.deliveries.find(d => d.kind === 'connection_restored')?.alert.last_confirmed_fix?.seq, 3);
  assert.equal(read<{ n: number }>('SELECT count(seq) AS n FROM events').n, 3);

  clock.now += 6 * 60_000;
  await eventually(() => read<{ n: number }>("SELECT count(*) AS n FROM events WHERE kind='safety_confirmation_due'").n === 1);
  for (const action of ['arrived', 'cancel']) {
    const denied = await request<PspErrorResponse>(origin, path + '/' + action, 409, token, { request_id: randomUUID() });
    assert.equal(denied.error.code, 'invalid_state');
  }
  const badPin = await request<PspErrorResponse>(origin, path + '/safe', 403, token, { request_id: randomUUID(), pin: '1111' });
  assert.equal(badPin.error.code, 'invalid_pin');
  assert.equal((await feed(origin, options.operatorToken)).alerts[0]!.closed_at_ms, null);

  const safeBody = { request_id: randomUUID(), pin: PIN };
  const safe = await request<PspCommandAck>(origin, path + '/safe', 200, token, safeBody);
  assert.equal(safe.state, 'SAFE_CONFIRMED');
  const closed = await feed(origin, options.operatorToken);
  assert.equal(closed.alerts[0]!.state, 'CLOSED_SAFE');
  assert.equal(closed.alerts[0]!.trip_state, 'COMPLETED');
  assert.deepEqual(new Set(closed.deliveries.filter(d => d.kind === 'closed_safe').map(d => d.recipient)),
    new Set(['dispatcher', 'test:alfa', 'test:bravo']));
  assert.deepEqual(await request(origin, path + '/safe', 200, token, safeBody), safe);
  assert.equal((await feed(origin, options.operatorToken)).deliveries.length, 9);
  assert.equal(read<{ n: number }>("SELECT count(*) AS n FROM events WHERE kind='safe'").n, 1);
  const late = new ReplayClient(clientPath);
  try {
    assert.equal((await late.send(origin, [4])).state, 'COMPLETED');
  } finally {
    late.close();
  }
  assert.equal((await feed(origin, options.operatorToken)).alerts[0]!.last_confirmed_fix?.seq, 3);
  assert.equal(read<{ n: number }>('SELECT count(seq) AS n FROM events').n, 4);
});

test('registration replay and authoritative check-in revision survive force-kill and catch up on startup', async t => {
  const { options, clock, open, processServer, read } = setup(t);
  const first = await processServer();
  const input = await registrationFor(first.origin);
  const firstAck = await request<PspRegisterAck>(first.origin, '/trips', 201, undefined, input);
  const { token, trip_id } = firstAck;
  const path = '/trips/' + trip_id;
  assert.deepEqual(await request(first.origin, '/trips', 200, undefined, input), firstAck);
  const stored = read<{ token_hash: string; registration_ack: string; pin_verifier: string }>(
    'SELECT token_hash, registration_ack, pin_verifier FROM trips');
  assert.notEqual(stored.token_hash, token);
  assert.notEqual(stored.pin_verifier, input.pin_hash);
  assert.equal(stored.registration_ack.includes(token), false);
  assert.equal(stored.registration_ack.includes(input.registration_nonce), false);
  const changed = await request<PspErrorResponse>(first.origin, '/trips', 409, undefined,
    { ...input, registration_nonce: randomBytes(32).toString('hex') });
  assert.equal(changed.error.code, 'idempotency_conflict');
  const past = await request<PspErrorResponse>(first.origin, '/trips', 409, undefined,
    { ...input, trip_id: randomUUID(), eta_offset_s: -1 });
  assert.equal(past.error.code, 'deadline_in_past');

  const change = { request_id: randomUUID(), expected_revision: 0, eta_offset_s: 600 };
  const updated = await request<PspCommandAck>(first.origin, path + '/extend', 200, token, change);
  assert.equal(updated.deadline_revision, 1);
  assert.equal(updated.check_in_at_ms, START + 600_000);
  assert.equal(updated.alert_at_ms, START + 4_200_000);
  const rejected = await request<PspErrorResponse>(first.origin, path + '/extend', 409, token,
    { ...change, request_id: randomUUID(), eta_offset_s: 700 });
  assert.equal(rejected.error.code, 'deadline_revision_conflict');
  assert.equal(rejected.error.trip?.deadline_revision, 1);
  const wrongReplay = await request<PspErrorResponse>(first.origin, path + '/extend', 409, token,
    { ...change, eta_offset_s: 700 });
  assert.equal(wrongReplay.error.code, 'idempotency_conflict');

  await kill(first.child);
  clock.now = firstAck.alert_at_ms + 1;
  const second = await open();
  assert.deepEqual(await request(second.origin, '/trips', 200, undefined, input), firstAck);
  assert.deepEqual(await request(second.origin, path + '/extend', 200, token, change), updated);
  assert.equal((await request<PspTripStatus>(second.origin, path, 200, token)).state, 'OVERDUE');
  assert.equal((await feed(second.origin, options.operatorToken)).alerts.length, 0);
  await second.close();

  clock.now = updated.alert_at_ms + 500;
  const third = await open();
  const unconfirmed = await feed(third.origin, options.operatorToken);
  assert.equal(unconfirmed.alerts.length, 1);
  assert.equal(unconfirmed.alerts[0]!.late_evaluated, true);
  assert.equal(unconfirmed.alerts[0]!.predicted_zone, null);
  assert.equal(unconfirmed.alerts[0]!.zone_unavailable, 'no_confirmed_fix');
  assert.equal(unconfirmed.deliveries.length, 3);
  await third.close();
  const fourth = await open();
  assert.deepEqual(await feed(fourth.origin, options.operatorToken), unconfirmed);
  assert.equal(read<{ n: number }>("SELECT count(*) AS n FROM events WHERE kind='alert_due'").n, 1);
});

test('operator authorization, audited reason and retention keep an unresolved alert open', async t => {
  const { options, clock, open, read } = setup(t);
  options.completedRetentionSeconds = 2;
  options.alertRetentionSeconds = 4;
  const { origin } = await open();
  const makeTrip = async () => {
    const input = await registrationFor(origin);
    return request<PspRegisterAck>(origin, '/trips', 201, undefined, input);
  };
  const active = await makeTrip();
  const ordinary = await makeTrip();
  const request_id = randomUUID();
  const operator = '/dispatcher/trips/' + active.trip_id;
  const path = '/trips/' + active.trip_id;
  await request(origin, '/trips/' + ordinary.trip_id + '/arrived', 200, ordinary.token, { request_id: randomUUID() });
  const raised = await request<PspCommandAck>(origin, path + '/manual-sos', 200, active.token, { request_id });
  assert.equal(raised.state, 'ALERT_ACTIVE');
  assert.equal((await request<PspErrorResponse>(origin, operator + '/close', 401, active.token,
    { request_id: randomUUID(), reason: 'тест' })).error.code, 'unauthorized');
  assert.equal((await request<PspErrorResponse>(origin, operator + '/close', 400, options.operatorToken,
    { request_id: randomUUID(), reason: ' ' })).error.code, 'invalid_request');
  await request(origin, operator + '/ack', 200, options.operatorToken, { request_id: randomUUID() });
  const initialFeed = await feed(origin, options.operatorToken);
  assert.equal(initialFeed.alerts[0]!.state, 'OPERATOR_ACK');
  assert.equal(initialFeed.alerts[0]!.confirmed, true);
  assert.equal(initialFeed.deliveries.length, 3);
  clock.now += 4_000;
  await eventually(() => read<{ n: number }>("SELECT count(*) AS n FROM events WHERE kind='retention_redacted'").n === 1);
  assert.equal(read<{ n: number }>('SELECT count(*) AS n FROM trips').n, 1);
  assert.equal(read<{ n: number }>('SELECT count(*) AS n FROM event_payloads').n, 0);
  const expired = await feed(origin, options.operatorToken);
  assert.equal(expired.alerts[0]!.closed_at_ms, null);
  assert.equal(expired.alerts[0]!.plan, null);
  assert.equal(expired.alerts[0]!.zone_unavailable, 'retention_expired');
  assert.equal(expired.deliveries.length, 0);
  assert.equal((await request<PspErrorResponse>(origin, '/trips/' + ordinary.trip_id, 404, ordinary.token)).error.code, 'not_found');

  const body = { request_id: randomUUID(), reason: 'Дозвонились в симуляторе' };
  const closed = await request<PspCommandAck>(origin, operator + '/close', 200, options.operatorToken, body);
  assert.equal(closed.state, 'SAFE_CONFIRMED');
  const after = await feed(origin, options.operatorToken);
  assert.equal(after.alerts[0]!.state, 'CLOSED_OPERATOR');
  assert.equal(after.alerts[0]!.operator_close_reason, body.reason);
  assert.equal(after.alerts[0]!.trip_state, 'COMPLETED');
  assert.equal(after.deliveries.filter(d => d.kind === 'closed_operator').length, 3);
  assert.deepEqual(await request(origin, operator + '/close', 200, options.operatorToken, body), closed);
  clock.now += 2_000;
  await eventually(() => read<{ n: number }>('SELECT count(*) AS n FROM trips').n === 0);
});
