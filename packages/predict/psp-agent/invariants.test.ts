import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import type { AgentInput, AgentState, AgentSyncResult } from '@remiel/contracts/psp-agent';
import type { LocationFix } from '@remiel/contracts/predict';
import { clock, deadline, fix, plan, signal, token, tripId } from '../test-support/fixtures.ts';
import { agentStep, initialAgentState } from './index.ts';
import { retryDelayMs } from './retry.ts';

const activate: AgentInput = { kind: 'user', cmd: { kind: 'activate', plan } };
const pending = (): AgentState => agentStep(initialAgentState(), activate, clock()).state;
type ServerResult = AgentSyncResult extends infer Result
  ? Result extends AgentSyncResult ? Omit<Result, 'trip_id' | 'request_id'> : never : never;

function ack(state: AgentState, result: ServerResult, monoMs = 1, skewMs = 0) {
  assert.ok(state.in_flight);
  return agentStep(state, {
    kind: 'sync_result', r: { ...result, request_id: state.in_flight.id, trip_id: tripId },
  }, clock(monoMs, skewMs));
}

const armed = (): AgentState => ack(pending(), { kind: 'registered', token, deadline: deadline() }).state;

test('property: local events cannot arm PSP or close an alert, and Offline SOS stays available', () => {
  const localActions: fc.Arbitrary<AgentInput> = fc.oneof(
    fc.constant({ kind: 'tick' } as const), fc.constant({ kind: 'restored' } as const),
    fc.integer({ min: 0, max: 100 }).map(pct => ({ kind: 'battery' as const, pct })),
    fc.integer({ min: 0, max: 150 }).map(speed => ({ kind: 'obd' as const, summary: { speed_kmh: speed } })),
    fc.integer({ min: 1, max: 9_999 }).map(i => ({ kind: 'gnss' as const, fix: fix(i, { speed_mps: 30 }) })),
    fc.boolean().map(online => ({ kind: 'net' as const, s: signal(0, { transport: online ? 'cellular' : 'none' }) })),
    fc.constant({ kind: 'user', cmd: { kind: 'offline_sos' } } as const),
  );
  const alert = ack(armed(), {
    kind: 'pings_acked', acked_up_to: 1, acked_seqs: [1], snapshot: { trip: 'RECOVERY_PENDING', alert_id: 'alert' },
  }).state;
  fc.assert(fc.property(fc.array(localActions, { maxLength: 45 }), fc.integer(), (actions, wallSkew) => {
    for (let state of [pending(), alert]) {
      const phase = state.trip;
      for (const [index, input] of actions.entries()) {
        const step = agentStep(state, input, clock(index * 45_000, wallSkew));
        assert.equal(step.state.trip, phase);
        assert.equal(step.state.token, state.token);
        assert.equal(step.state.alert, state.alert);
        assert.deepEqual(step.state.last_acked_plan, state.last_acked_plan);
        assert.equal(step.effects[0]?.kind, 'state.save');
        if (input.kind === 'user') assert.ok(step.effects.some(effect => effect.kind === 'sos.offline'));
        state = step.state;
      }
    }
  }), { seed: 1_029 });
});

test('only matching server ACKs can arm and change the acknowledged deadline', () => {
  const registered = pending();
  assert.equal(registered.last_acked_plan, null);
  for (const ids of [{ request_id: 88, trip_id: tripId }, { request_id: 1, trip_id: 'another-trip' }]) {
    const wrong = agentStep(registered, { kind: 'sync_result', r: {
      ...ids, kind: 'registered', token, deadline: deadline(),
    } }, clock(50, 7_200_000));
    assert.equal(wrong.state, registered);
    assert.deepEqual(wrong.effects, []);
  }
  const tracking = ack(armed(), {
    kind: 'pings_acked', acked_up_to: 1, acked_seqs: [1], snapshot: { trip: 'TRACKING' },
  }).state;
  const changed = agentStep(tracking, { kind: 'user', cmd: { kind: 'extend', eta_offset_s: 180 } }, clock(10, 7_200_000));
  assert.deepEqual(changed.state.last_acked_plan?.deadline, deadline());
  const mutation = changed.effects.find(e => e.kind === 'outbox.enqueue');
  assert.equal(mutation?.item.kind, 'control');
  if (mutation?.item.kind === 'control') assert.deepEqual(mutation.item.command, {
    kind: 'extend', eta_offset_s: 180, expected_revision: 0,
  });
  const stale = ack(changed.state, { kind: 'control_acked', snapshot: { trip: 'TRACKING' }, deadline: deadline() }, 11);
  assert.deepEqual(stale.state.last_acked_plan?.deadline, deadline());
  assert.ok(stale.state.pending_control);
  const confirmed = ack(changed.state, {
    kind: 'control_acked', snapshot: { trip: 'TRACKING' }, deadline: deadline(180, 1),
  }, 11, -7_200_000);
  assert.deepEqual(confirmed.state.last_acked_plan?.deadline, deadline(180, 1));
  assert.equal(confirmed.state.pending_control, null);
});

test('registration honors the selected grace and refuses an ACK with different deadline terms', () => {
  const chosen = { ...plan, eta: { ...plan.eta, grace_s: 2_700, deadline_s: 2_820 } };
  const registration = agentStep(initialAgentState(), { kind: 'user', cmd: { kind: 'activate', plan: chosen } }, clock());
  const register = registration.effects.find(effect => effect.kind === 'outbox.enqueue');
  assert.equal(register?.item.kind, 'register');
  if (register?.item.kind === 'register') assert.equal(register.item.grace_s, 2_700);

  const rejected = ack(registration.state, { kind: 'registered', token, deadline: deadline() });
  assert.equal(rejected.state.trip, 'REGISTRATION_PENDING');
  assert.equal(rejected.state.token, null);
  const accepted = ack(registration.state, { kind: 'registered', token, deadline: {
    ...deadline(), grace_s: 2_700, alert_at_server_ms: deadline().conservative_at_server_ms + 2_700_000,
  } });
  assert.equal(accepted.state.trip, 'ARMED');
  assert.equal(accepted.state.last_acked_plan?.grace_s, 2_700);
});

test('prediction payloads do not enter observed position or ping state through the JSON boundary', () => {
  const start = armed();
  const wrongKind = { ...fix(10), kind: 'prediction' } as unknown as LocationFix;
  const step = agentStep(start, { kind: 'gnss', fix: wrongKind }, clock(10));
  assert.equal(step.state.last_fix, null);
  assert.equal(step.state.seq, start.seq);
  assert.ok(step.effects.every(effect => effect.kind !== 'outbox.enqueue'));
});

test('trusted closure is tied to the current alert and requires an operator reason or safety confirmation', () => {
  const recovery = ack(armed(), {
    kind: 'pings_acked', acked_up_to: 1, acked_seqs: [1], snapshot: { trip: 'RECOVERY_PENDING', alert_id: 'alert' },
  }).state;
  const open = agentStep(recovery, { kind: 'tick' }, clock(70_000)).state;
  for (const snapshot of [
    { trip: 'COMPLETED', alert_id: 'alert' } as const,
    { trip: 'SAFE_CONFIRMED', alert_id: 'alert', closure: { kind: 'operator_close', reason: '  ' } } as const,
    { trip: 'SAFE_CONFIRMED', alert_id: 'other', closure: { kind: 'safe_confirm' } } as const,
  ]) {
    const result = ack(open, { kind: 'pings_acked', acked_seqs: [2], acked_up_to: 2, snapshot }, 70_001);
    assert.equal(result.state.trip, 'RECOVERY_PENDING');
    assert.equal(result.state.alert, 'RAISED');
  }
  const closed = ack(open, { kind: 'pings_acked', acked_seqs: [2], acked_up_to: 2, snapshot: {
    trip: 'SAFE_CONFIRMED', alert_id: 'alert', closure: { kind: 'operator_close', reason: 'Contact made' },
  } }, 70_001);
  assert.equal(closed.state.trip, 'SAFE_CONFIRMED');
  assert.equal(closed.state.alert, 'CLOSED_OPERATOR');
});

test('property: deterministic retry jitter stays inside its exponential window and 5-minute cap', () => {
  fc.assert(fc.property(fc.uuid(), fc.integer({ min: 1, max: 255 }), (id, count) => {
    const cap = Math.min(300_000, 10_000 * 2 ** Math.min(count - 1, 5));
    const delay = retryDelayMs(id, count);
    assert.ok(delay >= cap / 2 && delay <= cap);
    assert.equal(delay, retryDelayMs(id, count));
  }), { seed: 5_228 });
  let state = pending();
  for (let count = 1; count <= 7; count++) {
    const failed = ack(state, { kind: 'failed', code: 'service_unavailable', retryable: true, server_reached: true }, state.retry_at_mono_ms);
    assert.equal(failed.state.retry_attempts, count);
    assert.equal(failed.state.failures, 0);
    assert.equal(failed.state.retry_at_mono_ms - state.retry_at_mono_ms, retryDelayMs(tripId, count));
    state = agentStep(failed.state, { kind: 'tick' }, clock(failed.state.retry_at_mono_ms)).state;
    assert.equal(state.trip, 'REGISTRATION_PENDING');
    assert.equal(state.token, null);
    assert.ok(state.in_flight);
  }
});
