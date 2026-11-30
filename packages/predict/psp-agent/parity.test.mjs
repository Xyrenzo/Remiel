import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import { getQuickJS } from 'quickjs-emscripten';
import { clock, fix, plan, signal } from '../test-support/fixtures.ts';

test('APK-format Node and QuickJS bundles agree through registration, coverage, offline restore and extension', async () => {
  const entry = fileURLToPath(new URL('./index.ts', import.meta.url));
  const bundle = (await build({
    entryPoints: [entry], platform: 'neutral', format: 'iife', globalName: 'Agent', bundle: true,
    target: 'es2022', write: false,
  })).outputFiles[0].text;
  const example = {
    plan: {
      ...plan, coverage_route: [{
        length_m: 1_000, geometry: [[0, 0], [0.009, 0]],
        no_coverage: { value: true, source: 'synthetic test', status: 'inferred' },
      }],
    },
    clock: clock(0, 7_200_000), fix: fix(1, { lon: 0.0045 }),
    offline: signal(0, { transport: 'none' }), online: signal(1), server: clock().wall_ms, token: 'd'.repeat(64),
  };
  const script = `(${exercise.toString()})(${JSON.stringify(example)})`;
  const node = vm.createContext({});
  vm.runInContext(bundle, node);
  const expected = vm.runInContext(script, node);
  const qjs = (await getQuickJS()).newContext();
  try {
    qjs.unwrapResult(qjs.evalCode(bundle)).dispose();
    const result = qjs.unwrapResult(qjs.evalCode(script));
    try { assert.equal(qjs.getString(result), expected); }
    finally { result.dispose(); }
  } finally { qjs.dispose(); }
  const { state, effects } = JSON.parse(expected);
  assert.equal(state.trip, 'TRACKING');
  assert.equal(state.last_acked_plan.deadline.revision, 1);
  assert.ok(effects.some(e => e.kind === 'outbox.enqueue' && e.item.kind === 'checkpoint'));
});

// Serialized into both engines. Keep dependencies inside the JSON boundary.
function exercise(example) {
  let state = Agent.initialAgentState();
  const effects = [];
  let now = example.clock;
  const dispatch = (input) => {
    const step = Agent.agentStep(state, input, now);
    state = JSON.parse(JSON.stringify(step.state));
    effects.push(...step.effects);
    return step.effects;
  };
  const acknowledge = (batch, status, body) => {
    const effect = batch.find(e => e.kind === 'http.send');
    const records = effects.filter(e => e.kind === 'outbox.enqueue').map(e => e.item);
    const prepared = Agent.preparePspRequest(effect, records);
    const r = Agent.decodePspResponse(effect, prepared, { status, body: {
      trip_id: example.plan.trip_id, registered_at_ms: example.server, server_now_ms: example.server,
      check_in_at_ms: example.server + 120_000, alert_at_ms: example.server + 3_720_000,
      deadline_revision: 0, grace_s: 3_600, ...body(prepared),
    } });
    return dispatch({ kind: 'sync_result', r });
  };
  const activation = dispatch({ kind: 'user', cmd: { kind: 'activate', plan: example.plan } });
  dispatch({ kind: 'gnss', fix: example.fix });
  const ping = acknowledge(activation, 201, () => ({ ack: 'registered', token: example.token, state: 'ARMED' }));
  acknowledge(ping, 200, () => ({ ack: 'pings', acked_up_to: 1, results: [{ seq: 1, status: 'accepted' }], state: 'TRACKING' }));
  dispatch({ kind: 'net', s: example.offline });
  now = { wall_ms: now.wall_ms + 70_000, mono_ms: 70_000 };
  dispatch({ kind: 'tick' });
  // A control can queue while offline and the user's Offline SOS is still available.
  dispatch({ kind: 'user', cmd: { kind: 'extend', eta_offset_s: 210 } });
  dispatch({ kind: 'user', cmd: { kind: 'offline_sos' } });
  now = { wall_ms: now.wall_ms + 5_000, mono_ms: 1 };
  const restored = dispatch({ kind: 'restored' });
  const pendingPings = acknowledge(restored, 200, (prepared) => ({
    ack: 'extend', request_id: prepared.command.uuid, state: 'TRACKING',
    check_in_at_ms: example.server + 210_000, alert_at_ms: example.server + 3_810_000, deadline_revision: 1,
  }));
  acknowledge(pendingPings, 200, (prepared) => ({
    ack: 'pings', state: 'TRACKING', acked_up_to: prepared.sent_seqs.at(-1),
    results: prepared.sent_seqs.map(seq => ({ seq, status: 'accepted' })),
  }));
  dispatch({ kind: 'net', s: example.online });
  return JSON.stringify({ state, effects });
}
