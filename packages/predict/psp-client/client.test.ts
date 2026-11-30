import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  PSP_DEFAULT_GRACE_S, PSP_MIN_GRACE_S, type PspCommandAck, type PspDispatcherFeed,
  type PspPingBatchAck, type PspPingBatchRequest, type PspTripStatus,
} from '@remiel/contracts/psp';
import type { AgentOutboxItem, AgentState } from '@remiel/contracts/psp-agent';
import { createPspServer } from '../../../apps/psp-server/src/http.ts';
import { PspService, hashPin } from '../../../apps/psp-server/src/service.ts';
import { syntheticReachability } from '../../../apps/psp-server/src/zone.ts';
import { initialAgentState } from '../psp-agent/index.ts';
import { clock, deadline, epoch, fix, plan, signal, tripId } from '../test-support/fixtures.ts';
import { fetchPspTransport, PspClient, type PspHostEffect, type PspHttpRequest, type PspHttpResponse } from './index.ts';
import { SqlitePspJournal } from './sqlite.ts';

const PIN = '123456';
const operatorToken = 'test-operator-token-for-psp-simulator';
const range = { kind: 'pings', after_seq: 0, up_to_seq: 1_000, max_batch: 100 } as const;

async function startSimulator(t: TestContext, dbPath = ':memory:') {
  let now = epoch;
  const service = new PspService({
    dbPath, now: () => now, secret: 'fixture-psp-secret-only-used-in-tests', operatorToken,
    completedRetentionSeconds: 604_800, alertRetentionSeconds: 2_592_000, defaultGraceSeconds: PSP_DEFAULT_GRACE_S,
    reachable: syntheticReachability,
  });
  const server = createPspServer(service, 60_000);
  t.after(async () => {
    try {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    } finally {
      service.close();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = `http://127.0.0.1:${address.port}`;
  return {
    endpoint,
    transport: fetchPspTransport(endpoint),
    advanceTo(wallMs: number) {
      now = wallMs;
      service.watchdog();
    },
  };
}

test('PSP client over loopback: lost registration/extension ACKs, SQLite restart, abrupt blackout and recovery', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'predict-psp-'));
  const clientPath = join(folder, 'client.sqlite');
  const serverPath = join(folder, 'server.sqlite');
  let serverNow = epoch;
  let elapsed = 0;
  const service = new PspService({
    dbPath: serverPath, now: () => serverNow, secret: 'fixture-psp-secret-only-used-in-tests', operatorToken,
    completedRetentionSeconds: 604_800, alertRetentionSeconds: 2_592_000, defaultGraceSeconds: 3_600,
    newAlertId: () => '33333333-4444-4555-8666-777777777777', reachable: syntheticReachability,
  });
  const server = createPspServer(service, 60_000);
  let journal = new SqlitePspJournal(clientPath);
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    service.close();
    journal.close();
    rmSync(folder, { recursive: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const fetchTransport = fetchPspTransport(`http://127.0.0.1:${address.port}`);
  const sent: { request: PspHttpRequest; response?: PspHttpResponse }[] = [];
  const effects: PspHostEffect[] = [];
  const errors: unknown[] = [];
  let pendingRequests: Promise<PspHttpResponse>[] = [];
  let dropPath: string | null = null;
  const openClient = () => new PspClient({
    journal, now: () => clock(elapsed, 7_200_000),
    send(request) {
      const line: (typeof sent)[number] = { request };
      sent.push(line);
      const task = fetchTransport(request).then(response => {
        line.response = response;
        if (dropPath === request.path) {
          dropPath = null;
          throw new Error('Fixture: response lost after server commit');
        }
        return response;
      });
      pendingRequests.push(task);
      return task;
    }, onEffect: effect => effects.push(effect), onError: error => errors.push(error),
  });
  const settle = async () => {
    while (pendingRequests.length) {
      const batch = pendingRequests;
      pendingRequests = [];
      await Promise.allSettled(batch);
      await setImmediate();
    }
    assert.deepEqual(errors, []);
  };
  const tick = (at: number) => {
    elapsed = at;
    client.dispatch({ kind: 'tick' });
  };
  let client = openClient();
  client.dispatch({ kind: 'net', s: signal(0, { transport: 'none' }) });
  client.dispatch({ kind: 'user', cmd: { kind: 'activate', plan: { ...plan, pin_hash: hashPin(tripId, PIN) } } });
  client.dispatch({ kind: 'user', cmd: { kind: 'offline_sos' } });
  assert.ok(effects.some(effect => effect.kind === 'sos.offline'));
  assert.equal(sent.length, 0);
  assert.equal(client.state.trip, 'REGISTRATION_PENDING');
  assert.equal(client.state.token, null);

  const initialFix = fix(1, { t: clock(1, 7_200_000).wall_ms });
  client.dispatch({ kind: 'gnss', fix: initialFix });
  dropPath = '/trips';
  client.dispatch({ kind: 'net', s: signal() });
  await settle();
  assert.equal(sent[0]?.response?.status, 201);
  assert.equal(client.state.trip, 'REGISTRATION_PENDING');
  assert.equal(journal.read(tripId, { kind: 'register' }).length, 1);

  journal.close();
  journal = new SqlitePspJournal(clientPath);
  client = openClient();
  client.restore();
  client.dispatch({ kind: 'gnss', fix: initialFix });
  tick(client.state.retry_at_mono_ms);
  await settle();
  assert.equal(sent[1]?.response?.status, 200);
  assert.deepEqual(sent[1]?.request.body, sent[0]?.request.body);
  assert.equal(client.state.trip, 'TRACKING');
  assert.deepEqual(client.state.last_acked_plan?.deadline, deadline());
  const token = client.state.token!;
  assert.equal(client.state.acked_up_to, 1);

  const extendPath = `/trips/${tripId}/extend`;
  dropPath = extendPath;
  client.dispatch({ kind: 'user', cmd: { kind: 'extend', eta_offset_s: 300 } });
  await settle();
  assert.deepEqual(client.state.last_acked_plan?.deadline, deadline());
  const queued = journal.read(tripId, { kind: 'control', control_id: 1 });
  assert.equal(queued.length, 1);
  tick(client.state.retry_at_mono_ms);
  await settle();
  assert.deepEqual(client.state.last_acked_plan?.deadline, deadline(300, 1));
  const extendsSent = sent.filter(row => row.request.path === extendPath);
  assert.equal(extendsSent.length, 2);
  assert.deepEqual(extendsSent[1]?.request.body, extendsSent[0]?.request.body);
  assert.equal(journal.read(tripId, { kind: 'control', control_id: 1 }).length, 0);

  serverNow = epoch + 120_000;
  client.dispatch({ kind: 'user', cmd: { kind: 'extend', eta_offset_s: 60 } });
  await settle();
  assert.deepEqual(client.state.last_acked_plan?.deadline, deadline(300, 1));
  assert.ok(effects.some(effect => effect.kind === 'notify' && effect.detail === 'deadline_in_past'));

  client.dispatch({ kind: 'net', s: signal(100_000, { transport: 'none' }) });
  assert.equal(client.state.checkpoint_queued, false);
  const nextPing = client.state.next_ping_mono_ms;
  client.dispatch({ kind: 'gnss', fix: fix(95_000, { lon: 0.00025, speed_mps: 25 }) });
  tick(nextPing);
  const backlog = journal.read(tripId, range);
  assert.equal(backlog[0]?.kind, 'ping');
  assert.ok(backlog.length > 0);
  const oldSeq = client.state.seq;
  journal.close();
  journal = new SqlitePspJournal(clientPath);
  client = openClient();
  assert.equal(client.state.token, token);
  assert.equal(client.state.seq, oldSeq);
  assert.deepEqual(journal.read(tripId, range), backlog);

  serverNow = deadline(300, 1).alert_at_server_ms;
  service.watchdog();
  const open = service.feed(operatorToken);
  assert.equal(open.alerts[0]?.trip_state, 'ALERT_ACTIVE');
  assert.equal(open.alerts[0]?.confirmed, false);
  assert.equal(open.alerts[0]?.last_confirmed_fix?.seq, 1);
  assert.equal(open.alerts[0]?.last_confirmed_fix?.device_time_ms, initialFix.t);
  assert.equal(open.alerts[0]?.predicted_zone?.status, 'inferred');
  assert.equal(open.alerts[0]?.predicted_zone && 'lat' in open.alerts[0].predicted_zone, false);

  // A three-hour no-contact period and a moving fix cannot close the alert.
  serverNow += 3 * 3_600_000;
  tick(1);
  await settle();
  client.restore();
  await settle();
  assert.equal(client.state.trip, 'RECOVERY_PENDING');
  assert.ok(client.state.seq > oldSeq);
  assert.equal(client.state.seq, client.state.acked_up_to);
  assert.deepEqual(journal.read(tripId, range), []);
  assert.equal(service.feed(operatorToken).alerts[0]?.closed_at_ms, null);

  client.dispatch({ kind: 'user', cmd: { kind: 'need_help' } });
  await settle();
  assert.equal(sent.at(-1)?.request.path, `/trips/${tripId}/need-help`);
  assert.equal(client.state.trip, 'ALERT_ACTIVE');
  tick(elapsed + 65_000);
  await settle();
  assert.equal(client.state.trip, 'RECOVERY_PENDING');
  client.dispatch({ kind: 'user', cmd: { kind: 'safe_confirm', pin: PIN } });
  await settle();
  assert.equal(client.state.alert, 'CLOSED_SAFE');
  const closed = service.feed(operatorToken);
  assert.deepEqual(closed.deliveries.filter(d => d.kind === 'closed_safe').map(d => d.recipient).sort(),
    ['dispatcher', 'test:family', 'test:friend']);
  const audit = new DatabaseSync(serverPath, { readOnly: true });
  try {
    assert.deepEqual(audit.prepare("SELECT kind, COUNT(*) AS n FROM events WHERE kind IN ('registered', 'extend', 'safe') GROUP BY kind")
      .all().map(row => [row.kind, row.n]), [['extend', 1], ['registered', 1], ['safe', 1]]);
  } finally {
    audit.close();
  }
});

test('journal and outbox commit together before effects, with immutable per-trip ping identity', async () => {
  const journal = new SqlitePspJournal(':memory:');
  try {
    const item: AgentOutboxItem = {
      kind: 'ping', trip_id: tripId, seq: 1, t: epoch, fix: null, route_progress_m: null,
      expected_offset_s: 60, check_in_offset_s: 120, battery_pct: null, obd: null, checkpoint_reasons: [],
    };
    const storeState = { ...initialAgentState(), seq: 1 };
    const save = { kind: 'state.save', event: 'tick', at_wall_ms: epoch } as const;
    const enqueue = { kind: 'outbox.enqueue', item } as const;
    journal.commit(storeState, save, [enqueue, enqueue]);
    const otherTrip = 'other-trip';
    journal.commit(storeState, save, [{ ...enqueue, item: { ...item, trip_id: otherTrip } }]);
    assert.throws(() => journal.commit({ ...storeState, seq: 2 }, save, [
      { ...enqueue, item: { ...item, seq: 2 } }, { ...enqueue, item: { ...item, battery_pct: 2 } },
    ]), /identity reused/);
    assert.equal(journal.load()?.seq, 1);
    assert.deepEqual(journal.read(tripId, range), [item]);
    assert.deepEqual(journal.read(otherTrip, range), [{ ...item, trip_id: otherTrip }]);

    let attempted = 0;
    const failed = new PspClient({
      journal: { load: () => journal.load(), read: () => [], commit: () => { throw new Error('fixture write failed'); } },
      now: clock, send: async () => { attempted++; return { status: 503, body: {} }; },
      onEffect: () => { attempted++; }, onError(error) { throw error; },
    });
    assert.throws(() => failed.dispatch({ kind: 'user', cmd: { kind: 'activate', plan } }), /fixture write failed/);
    await setImmediate();
    assert.equal(attempted, 0);
    assert.equal(failed.state.trip, 'DRAFT');
    assert.equal(journal.load()?.seq, 1);
  } finally {
    journal.close();
  }
});

test('a force-killed client replays a committed ping and resumes its acknowledged deadline revision', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'predict-psp-crash-'));
  const database = join(folder, 'handset.sqlite');
  const serverPath = join(folder, 'server.sqlite');
  const simulator = await startSimulator(t, serverPath);
  t.after(() => rmSync(folder, { recursive: true }));
  type Exchange = { request: PspHttpRequest; response: PspHttpResponse };
  const worker = fileURLToPath(new URL('../test-support/crash-client.ts', import.meta.url));

  async function boot<T>(phase: 'start' | 'resume'): Promise<T> {
    const child = fork(worker, [database, simulator.endpoint, phase], { execArgv: [] });
    const exiting = once(child, 'close');
    try {
      const message = await Promise.race([
        once(child, 'message', { signal: AbortSignal.timeout(15_000) }).then(([value]) => value as T),
        exiting.then(([code, signal]) => assert.fail(`Client exited before reporting: ${code ?? signal}`)),
      ]);
      if (phase === 'start') assert.ok(child.kill('SIGKILL'));
      const [code, signal] = await exiting;
      assert.deepEqual([code, signal], phase === 'start' ? [null, 'SIGKILL'] : [0, null]);
      return message;
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exiting;
    }
  }

  const lost = await boot<Exchange & { state: AgentState }>('start');
  assert.equal(lost.request.path, `/trips/${tripId}/pings`);
  assert.equal(lost.response.status, 200);
  assert.equal(lost.state.trip, 'TRACKING');
  assert.deepEqual(lost.state.last_acked_plan?.deadline, deadline(300, 1));
  const pendingSeq = lost.state.seq;
  assert.equal(lost.state.acked_up_to, pendingSeq - 1);
  assert.deepEqual((lost.response.body as PspPingBatchAck).results, [{ seq: pendingSeq, status: 'accepted' }]);

  const resumed = await boot<{
    restored: AgentState; state: AgentState; exchanges: Exchange[]; outbox: AgentOutboxItem[];
  }>('resume');
  assert.deepEqual(resumed.restored, lost.state);
  assert.equal(resumed.state.trip_id, tripId);
  assert.equal(resumed.state.trip, 'TRACKING');
  assert.equal(resumed.state.token, lost.state.token);
  assert.deepEqual(resumed.state.last_acked_plan?.deadline, deadline(300, 1));
  assert.equal(resumed.state.seq, pendingSeq + 1);
  assert.equal(resumed.state.acked_up_to, pendingSeq + 1);
  assert.deepEqual(resumed.outbox, []);
  assert.equal(resumed.exchanges.length, 1);
  const [replay] = resumed.exchanges;
  assert.equal(replay?.request.path, lost.request.path);
  assert.deepEqual(replay?.request.headers, lost.request.headers);
  const pings = (replay?.request.body as PspPingBatchRequest).pings;
  assert.deepEqual(pings.map(ping => ping.seq), [pendingSeq, pendingSeq + 1]);
  assert.deepEqual(pings[0], (lost.request.body as PspPingBatchRequest).pings[0]);
  assert.equal(replay?.response.status, 200);
  const replayAck = replay?.response.body as PspPingBatchAck;
  assert.equal(replayAck.deadline_revision, 1);
  assert.deepEqual(replayAck.results, [
    { seq: pendingSeq, status: 'duplicate' }, { seq: pendingSeq + 1, status: 'accepted' },
  ]);

  const audit = new DatabaseSync(serverPath, { readOnly: true });
  try {
    assert.deepEqual(audit.prepare("SELECT seq FROM events WHERE trip_id = ? AND kind = 'ping_received' ORDER BY seq")
      .all(tripId).map(row => row.seq), Array.from({ length: pendingSeq + 1 }, (_, index) => index + 1));
  } finally {
    audit.close();
  }
});

test('an acknowledged check-in change starts the configured grace before simulator delivery', async t => {
  for (const grace of [undefined, PSP_MIN_GRACE_S]) await t.test(grace === undefined ? '60-minute default' : '45-minute override', async t => {
    const simulator = await startSimulator(t);
    const journal = new SqlitePspJournal(':memory:');
    t.after(() => journal.close());
    let pending: Promise<PspHttpResponse>[] = [];
    const client = new PspClient({
      journal, now: clock, onEffect() {}, onError(error) { throw error; },
      send(request) {
        const task = simulator.transport(request);
        pending.push(task);
        return task;
      },
    });
    const settle = async () => {
      const responses: PspHttpResponse[] = [];
      while (pending.length) {
        const batch = pending;
        pending = [];
        responses.push(...await Promise.all(batch));
        await setImmediate();
      }
      return responses;
    };
    const read = async <T>(path: string, token: string): Promise<T> => {
      const response = await simulator.transport({ method: 'GET', path, headers: { authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      return response.body as T;
    };
    const feed = () => read<PspDispatcherFeed>('/dispatcher/feed', operatorToken);
    const assertQuiet = async () => {
      const snapshot = await feed();
      assert.equal(snapshot.simulator_only, true);
      assert.deepEqual(snapshot.alerts, []);
      assert.deepEqual(snapshot.deliveries, []);
    };
    client.dispatch({ kind: 'user', cmd: { kind: 'activate', plan, ...(grace === undefined ? {} : { grace_s: grace }) } });
    await settle();
    const token = client.state.token;
    const initial = client.state.last_acked_plan?.deadline;
    assert.ok(token && initial);
    assert.equal(initial.revision, 0);
    const graceSeconds = grace ?? 3_600;
    assert.equal(initial.grace_s, graceSeconds);

    client.dispatch({ kind: 'user', cmd: { kind: 'extend', eta_offset_s: 300 } });
    assert.deepEqual(client.state.last_acked_plan?.deadline, initial);
    const [reply] = await settle();
    assert.equal(reply?.status, 200);
    const ack = reply?.body as PspCommandAck;
    assert.equal(ack.ack, 'extend');
    assert.equal(ack.deadline_revision, 1);
    assert.equal(ack.check_in_at_ms, epoch + 300_000);
    assert.equal(ack.alert_at_ms, ack.check_in_at_ms + graceSeconds * 1_000);
    assert.deepEqual(client.state.last_acked_plan?.deadline, {
      registered_at_server_ms: epoch, conservative_at_server_ms: ack.check_in_at_ms,
      alert_at_server_ms: ack.alert_at_ms, grace_s: graceSeconds, revision: 1,
    });

    const status = () => read<PspTripStatus>(`/trips/${tripId}`, token);
    simulator.advanceTo(initial.conservative_at_server_ms);
    assert.equal((await status()).state, 'TRACKING');
    simulator.advanceTo(ack.check_in_at_ms);
    assert.equal((await status()).state, 'OVERDUE');
    await assertQuiet();
    simulator.advanceTo(initial.alert_at_server_ms);
    await assertQuiet();
    simulator.advanceTo(ack.alert_at_ms - 1);
    await assertQuiet();

    simulator.advanceTo(ack.alert_at_ms);
    const notified = await feed();
    assert.equal(notified.simulator_only, true);
    assert.equal(notified.alerts.length, 1);
    const alert = notified.alerts[0];
    assert.equal(alert?.trip_id, tripId);
    assert.equal(alert?.kind, 'deadline');
    assert.equal(alert?.trip_state, 'ALERT_ACTIVE');
    assert.equal(alert?.state, 'NOTIFIED');
    assert.equal(alert?.confirmed, false);
    assert.equal(alert?.raised_at_ms, ack.alert_at_ms);
    assert.deepEqual(notified.deliveries.map(delivery => ({
      alert_id: delivery.alert_id, recipient: delivery.recipient, kind: delivery.kind,
      channel: delivery.channel, delivered_at_ms: delivery.delivered_at_ms,
    })).sort((a, b) => a.recipient.localeCompare(b.recipient)),
    ['dispatcher', ...plan.contacts.toSorted()].map(recipient => ({
      alert_id: alert?.alert_id, recipient, kind: 'alert_raised', channel: 'simulator', delivered_at_ms: ack.alert_at_ms,
    })));
    simulator.advanceTo(ack.alert_at_ms + 1_000);
    assert.deepEqual((await feed()).deliveries, notified.deliveries);
  });
});
