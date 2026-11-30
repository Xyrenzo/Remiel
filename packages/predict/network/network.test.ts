import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { MobileCellSample } from '@remiel/contracts/mobile-bridge';
import type { NetworkSample } from '@remiel/contracts/predict';
import { clock, deadline, fix, plan, signal, token, tripId } from '../test-support/fixtures.ts';
import { agentStep, initialAgentState } from '../psp-agent/index.ts';
import { AndroidNetworkProvider, ReplayNetworkProvider, emptyNetworkHistory, planNetworkSync, updateNetworkHistory } from './index.ts';

// S7's real Mobile PoC artifact (check 06-cell). One stationary Wi-Fi snapshot,
// with missing SignalStrength RSRQ/SINR filled from the registered LTE CellInfo.
const pocSample: MobileCellSample = {
  t: 1_795_947_262_647, transport: 'wifi', validated: true, available: true,
  rat: 'lte', rsrp: -104, rsrq: -10, sinr: 2, rssi: null, level: null,
};

test('Android bridge and replay expose identical samples from the recorded Mobile PoC snapshot', async () => {
  const calls: string[] = [];
  let nativeListener: ((value: MobileCellSample) => void) | undefined;
  const android = new AndroidNetworkProvider({
    async getSnapshot() { return pocSample; },
    async startListening() { calls.push('start'); },
    async stopListening() { calls.push('stop'); },
    async addListener(event, listener) {
      calls.push(event);
      nativeListener = listener;
      return { async remove() { calls.push('remove'); nativeListener = undefined; } };
    },
  });
  const replay = ReplayNetworkProvider.fromCellSignalSamples([pocSample]);
  const samples: NetworkSample[] = [];
  const unsubscribe = android.subscribe(sample => samples.push(sample));
  const otherUnsubscribe = android.subscribe(() => {});
  await setImmediate();
  nativeListener?.(pocSample);
  assert.equal(await replay.getSample(), null);
  replay.advanceTo(pocSample.t);
  assert.deepEqual(samples, [await replay.getSample()]);
  assert.deepEqual(await android.getSample(), await replay.getSample());
  assert.equal(samples[0]?.transport, 'wifi');
  assert.equal(samples[0]?.rsrp, -104);
  assert.deepEqual(calls, ['signal', 'start']);
  unsubscribe();
  otherUnsubscribe();
  await setImmediate();
  assert.deepEqual(calls, ['signal', 'start', 'remove', 'stop']);
});

test('synthetic gradual deterioration sends a checkpoint as the signal trend crosses the threshold', async () => {
  const trace = [signal(0), signal(10_000, { rsrp: -97 }), signal(20_000, { rsrp: -103 }),
    signal(30_000, { transport: 'none', validated: false, rsrp: null })];
  const replay = new ReplayNetworkProvider(trace.toReversed());
  const start = agentStep(initialAgentState(), { kind: 'user', cmd: { kind: 'activate', plan } }, clock()).state;
  const registered = agentStep(start, { kind: 'sync_result', r: {
    kind: 'registered', trip_id: tripId, request_id: start.in_flight!.id, token, deadline: deadline(),
  } }, clock());
  let state = agentStep(registered.state, { kind: 'sync_result', r: {
    kind: 'pings_acked', trip_id: tripId, request_id: registered.state.in_flight!.id,
    acked_up_to: 1, acked_seqs: [1], snapshot: { trip: 'TRACKING' },
  } }, clock()).state;
  state = agentStep(state, { kind: 'gnss', fix: fix(1) }, clock(1)).state;
  const checkpoints: { elapsedMs: number; reasons: unknown }[] = [];
  const agentSends: number[] = [];
  replay.subscribe(sample => {
    const elapsedMs = sample.t - trace[0]!.t;
    const step = agentStep(state, { kind: 'net', s: sample }, clock(elapsedMs));
    state = step.state;
    for (const effect of step.effects) {
      if (effect.kind === 'outbox.enqueue' && effect.item.kind === 'checkpoint') {
        assert.equal(effect.item.fix?.kind, 'observed');
        checkpoints.push({ elapsedMs, reasons: effect.item.checkpoint_reasons });
      }
      if (effect.kind === 'http.send') agentSends.push(elapsedMs);
    }
  });
  replay.advanceTo(trace[0]!.t + 20_000);
  assert.equal(state.connectivity, 'DEGRADED');
  assert.equal(state.sync_plan.ping_period_ms, 15_000);
  assert.equal(state.sync_plan.sample_period_ms, 5_000);
  assert.deepEqual(checkpoints, [{ elapsedMs: 20_000, reasons: ['falling_signal'] }]);
  assert.deepEqual(agentSends, [20_000]);
  replay.advanceTo(trace.at(-1)!.t);
  assert.equal(state.connectivity, 'OFFLINE');
  assert.equal(state.sync_plan.ping_period_ms, 60_000);
  assert.throws(() => replay.advanceTo(trace[0]!.t), /monotonically/);
});

test('network EWMA weights all three metrics, expires stale history and distinguishes HTTP from transport failure', () => {
  const first = updateNetworkHistory(emptyNetworkHistory(), signal(), 0);
  assert.equal(updateNetworkHistory(first, signal(4_000, { rsrp: -120 }), 4_000), first);
  const second = updateNetworkHistory(first, signal(5_000, { rsrp: -110, rsrq: -20, sinr: -5 }), 5_000);
  assert.deepEqual([second.rsrp_x10, second.rsrq_x10, second.sinr_x10], [-960, -130, 20]);
  const fresh = updateNetworkHistory(second, signal(126_000, { rsrp: -115 }), 126_000);
  assert.deepEqual(fresh.rsrp_points, [[126_000, -1_150]]);
  assert.equal(planNetworkSync(signal(), fresh, 0, null, 126_000).connectivity, 'DEGRADED');
  assert.equal(planNetworkSync(signal(), fresh, 0, null, 246_001).connectivity, 'ONLINE');
  assert.deepEqual(planNetworkSync(signal(), first, 0, null, 0, 3).checkpoint_reasons, ['sync_failed']);
  assert.equal(planNetworkSync(signal(), first, 0, null, 0, 3).connectivity, 'DEGRADED');
  assert.equal(planNetworkSync(signal(), first, 3, null, 0).connectivity, 'OFFLINE');
});
