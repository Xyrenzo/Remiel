// Drives the APK's agent bundle against the real PSP simulator through the same JSON string calls
// that TripAgentService makes (step / prepare / decode). Run after `node plugins/build-agent.mjs`.
// The in-memory journal mirrors TripStore.kt; it does not test Kotlin, SQLite or Android.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { createPspServer } from '../../psp-server/src/http.ts';
import { PspService } from '../../psp-server/src/service.ts';
import { syntheticReachability } from '../../psp-server/src/zone.ts';

const source = readFileSync(new URL('../android/app/build/generated/remiel-agent/agent/agent.js', import.meta.url), 'utf8');
const sandbox = vm.createContext(Object.create(null));
vm.runInContext(source, sandbox);
const agent = vm.runInContext('RemielAgent', sandbox);

function host(base) {
  const outbox = new Map();
  let state = JSON.parse(agent.init());
  let mono = 0;
  const queue = [];
  const h = {
    online: true,
    paths: [],
    notices: [],
    get state() { return state; },
    pending: () => outbox.size,
    dispatch(input) {
      const now = { wall_ms: Date.now(), mono_ms: mono };
      const result = JSON.parse(agent.step(JSON.stringify(state), JSON.stringify(input), JSON.stringify(now)));
      state = result.state;
      for (const effect of result.effects) {
        if (effect.kind === 'outbox.enqueue') {
          const item = effect.item;
          const key = item.kind === 'register' ? 'register' : item.kind === 'control' ? `control:${item.control_id}` : `pings:${item.seq}`;
          outbox.set(key, item);
        } else if (effect.kind === 'outbox.ack') {
          const target = effect.target;
          if (target.kind === 'register') outbox.delete('register');
          if (target.kind === 'control') outbox.delete(`control:${target.control_id}`);
          if (target.kind === 'pings') {
            for (const [key, item] of outbox) {
              if (key.startsWith('pings:') && (item.seq <= target.acked_up_to || target.acked_seqs.includes(item.seq))) outbox.delete(key);
            }
          }
        } else if (effect.kind === 'http.send') queue.push(effect);
        else if (effect.kind === 'notify') h.notices.push(effect.code + (effect.detail ? `:${effect.detail}` : ''));
      }
    },
    async drain() {
      while (queue.length) {
        const effect = queue.shift();
        const { request } = effect;
        const items = [...outbox.values()].filter((item) => request.kind === 'register' ? item.kind === 'register'
          : request.kind === 'control' ? item.kind === 'control' && item.control_id === request.control_id
          : request.kind === 'pings' ? (item.kind === 'ping' || item.kind === 'checkpoint') && item.seq > request.after_seq
          : false);
        const prepared = JSON.parse(agent.prepare(JSON.stringify(effect), JSON.stringify(items)));
        let result;
        if (!h.online) {
          result = { request_id: effect.request_id, trip_id: effect.trip_id, kind: 'failed', code: 'network_error', retryable: true };
        } else {
          const response = await fetch(base + prepared.http.path, {
            method: prepared.http.method, headers: prepared.http.headers,
            body: prepared.http.body ? JSON.stringify(prepared.http.body) : undefined,
          });
          const body = await response.json();
          h.paths.push(`${prepared.http.method} ${prepared.http.path.replace(effect.trip_id, ':id')} ${response.status}`);
          result = JSON.parse(agent.decode(JSON.stringify(effect), JSON.stringify(prepared), JSON.stringify({ status: response.status, body })));
        }
        h.dispatch({ kind: 'sync_result', r: result });
      }
    },
    async advance(ms) {
      mono += ms;
      h.dispatch({ kind: 'tick' });
      await h.drain();
    },
  };
  return h;
}

test('APK agent bundle against the PSP simulator: register, offline backlog, restore, delivery, manual SOS', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'remiel-e2e-'));
  const service = new PspService({
    dbPath: join(directory, 'psp.sqlite'), secret: '1'.repeat(64), operatorToken: '2'.repeat(64),
    completedRetentionSeconds: 604_800, alertRetentionSeconds: 2_592_000, defaultGraceSeconds: 3_600,
    reachable: syntheticReachability,
  });
  const server = createPspServer(service, 10_000);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(async () => {
    await new Promise((done) => server.close(done));
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const policy = await (await fetch(`${base}/policy`)).json();
  const phone = host(base);
  const plan = {
    trip_id: crypto.randomUUID(), registration_nonce: 'a'.repeat(64), route_edge_ids: ['fixture:edge'], synthetic: true,
    eta: { method: 'deterministic', expected_s: 3600, conservative_s: 5400, deadline_s: 5400, grace_s: 3600 },
    consent: {
      accepted: true, policy_version: policy.policy_version,
      completed_retention_s: policy.completed_retention_s, alert_retention_s: policy.alert_retention_s,
    },
    contacts: ['test:friend'], pin_hash: 'b'.repeat(64),
  };
  const net = (transport) => ({ kind: 'net', s: { t: Date.now(), transport, validated: transport !== 'none', rat: 'lte', rsrp: -95, rsrq: -10, sinr: 8, rssi: null, level: 3 } });

  phone.dispatch(net('cellular'));
  phone.dispatch({ kind: 'user', cmd: { kind: 'activate', plan, grace_s: 3600 } });
  await phone.drain();
  await phone.advance(1_000);
  assert.ok(['ARMED', 'TRACKING'].includes(phone.state.trip), `registration: ${phone.state.trip} ${phone.notices}`);

  phone.online = false;
  phone.dispatch(net('none'));
  for (let i = 0; i < 6; i++) await phone.advance(600_000);
  const backlog = phone.pending();
  assert.ok(backlog >= 2, `offline backlog: ${backlog}`);

  // Process kill: state comes back from JSON, the monotonic clock and network are re-observed.
  phone.dispatch({ kind: 'restored' });
  phone.online = true;
  phone.dispatch(net('cellular'));
  for (let i = 0; i < 4; i++) await phone.advance(300_000);
  assert.equal(phone.state.acked_up_to, phone.state.seq, `unacked pings, notices: ${phone.notices}`);
  assert.equal(phone.pending(), 0);

  phone.dispatch({ kind: 'user', cmd: { kind: 'manual_sos' } });
  await phone.drain();
  assert.ok(phone.paths.some((path) => /\/manual-sos 200$/.test(path)), phone.paths.join('\n'));
  assert.equal(phone.state.trip, 'ALERT_ACTIVE');
  console.log(JSON.stringify({ backlog_while_offline: backlog, seq: phone.state.seq, acked: phone.state.acked_up_to,
    trip: phone.state.trip, requests: [...new Set(phone.paths)] }));
});
