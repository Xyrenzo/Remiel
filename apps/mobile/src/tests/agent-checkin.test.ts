// The native provider against PREDICT's reference client (same agent as the APK) and the PSP simulator.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchPspTransport, PspClient } from "@remiel/predict/psp-client";
import type { AgentInput, AgentOutboxItem, AgentState } from "@remiel/contracts/psp-agent";
import { createPspServer } from "../../../psp-server/src/http.ts";
import { PspService } from "../../../psp-server/src/service.ts";
import { syntheticReachability } from "../../../psp-server/src/zone.ts";
import { createAgentCheckIn } from "../domain/agent-checkin.ts";
import type { TripAgentPort } from "../domain/agent-checkin.ts";
import { PspRefusal } from "../domain/psp-provider.ts";
import type { SimulatorTransport } from "../domain/psp-provider.ts";
import { startWebviewAgent } from "../domain/webview-agent.ts";
import type { WebviewAgentPort } from "../domain/webview-agent.ts";
import { initialAgentState } from "@remiel/predict/psp-agent";
import { demoTrip } from "./t001.ts";

const direct: SimulatorTransport = async request => {
  const response = await fetch(request.url, {
    method: request.method, headers: request.headers, body: request.body ? JSON.stringify(request.body) : undefined,
  });
  return { status: response.status, body: await response.json() };
};

// The Android service ends a completed trip by itself, often before the app's next status check.
for (const serviceEndsTrip of [false, true]) test(`native agent provider: registration, offline check-in change, arrival stops the service${
  serviceEndsTrip ? " (service gone before the status check)" : ""}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "remiel-ui-agent-"));
  const service = new PspService({
    dbPath: join(dir, "psp.sqlite"), secret: randomBytes(32).toString("hex"),
    operatorToken: randomBytes(32).toString("hex"), reachable: syntheticReachability,
    defaultGraceSeconds: 3_600, completedRetentionSeconds: 7 * 86_400, alertRetentionSeconds: 30 * 86_400,
  });
  const server = createPspServer(service, 10_000);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let offline = false;
  let mono = 1_000;
  let client: PspClient | null = null;
  let stopped = false;
  const outbox: AgentOutboxItem[] = [];
  const send = fetchPspTransport(origin);
  const dispatch = (input: AgentInput) => client!.dispatch(input);
  let noticeLanguage: string | undefined;
  const agent: TripAgentPort = {
    async start(options) {
      noticeLanguage = (options as { language?: string }).language;
      let saved: AgentState | null = null;
      client = new PspClient({
        journal: {
          load: () => saved,
          commit(state, _save, mutations) {
            saved = state;
            for (const mutation of mutations) if (mutation.kind === "outbox.enqueue") outbox.push(mutation.item);
          },
          read: () => outbox,
        },
        now: () => ({ wall_ms: Date.now(), mono_ms: mono }),
        send: request => offline ? Promise.reject(new Error("offline")) : send(request),
        onEffect: () => {},
        onError: error => assert.fail(String(error)),
      });
      dispatch({ kind: "user", cmd: { kind: "activate", plan: options.plan as never, grace_s: 3_600 } });
    },
    async stop() { stopped = true; },
    async command(command) { dispatch({ kind: "user", cmd: command as never }); },
    async getState() {
      if (serviceEndsTrip && client?.state.trip === "COMPLETED") return { tripId: null, running: false, state: null } as never;
      return { tripId: client?.state.trip_id ?? null, running: !stopped, state: client?.state ?? null } as never;
    },
  };
  // Each poll advances the agent clock, as the service's alarm would.
  const wait = async () => {
    await new Promise(resolve => setTimeout(resolve, 15));
    mono += 20_000;
    if (client) dispatch({ kind: "tick" });
  };
  const provider = createAgentCheckIn({ agent, origin, transport: direct, wait, language: () => "kk" });

  try {
    assert.equal((await provider.getState()).phase, "draft");
    const deadline = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const armed = await provider.register({ trip: demoTrip, deadline, graceMin: 60, testContact: "family", pin: "4821" });
    assert.equal(armed.phase, "armed");
    assert.equal(armed.pendingAt, null);
    assert.equal(armed.graceMin, 60);
    assert.equal(noticeLanguage, "kk", "native notifications get the app language");

    offline = true;
    const later = new Date(Date.now() + 4 * 3_600_000).toISOString();
    const pending = await provider.requestChange(later);
    assert.ok(pending.pendingAt, "unacknowledged change is shown");
    assert.equal(pending.confirmedAt, armed.confirmedAt);
    offline = false;
    for (let i = 0; i < 20 && (await provider.getState()).pendingAt; i += 1) await wait();
    const acknowledged = await provider.getState();
    assert.equal(acknowledged.pendingAt, null);
    assert.notEqual(acknowledged.confirmedAt, armed.confirmedAt);

    const done = await provider.arrived!();
    assert.equal(done.phase, "safe");
    assert.equal(stopped, true);
    assert.equal((await provider.getState()).phase, "safe", "the screen keeps showing the confirmed arrival");
    await assert.rejects(provider.requestChange(later), PspRefusal);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    service.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("A(iv) WebView adapter drains pending inputs in order with the shared agent and retries after a failure", async () => {
  const inputs: AgentInput[] = [{ kind: "battery", pct: 80 }, { kind: "tick" }, { kind: "tick" }];
  let state = initialAgentState() as AgentState;
  const applied: number[] = [];
  let failures = 1;
  let listener: (() => void) | undefined;
  const port = {
    async getPendingInput() {
      const id = applied.length;
      const input = inputs[id];
      return { entry: input ? { id: id + 1, input, state, now: { wall_ms: 1_000 + id, mono_ms: id } } : null };
    },
    async applyStep(options: { id: number; state: unknown }) {
      if (failures-- > 0) throw new Error("service busy");
      applied.push(options.id);
      state = options.state as AgentState;
    },
    async addListener(_event: string, callback: () => void) {
      listener = callback;
      return { remove: async () => { listener = undefined; } };
    },
  } as unknown as WebviewAgentPort;
  const errors: unknown[] = [];
  const adapter = startWebviewAgent(port, { pollMs: 60_000, onError: error => errors.push(error) });
  await adapter.drain();
  listener!();
  await adapter.drain();
  assert.deepEqual(applied, [1, 2, 3]);
  assert.equal(errors.length, 1);
  await adapter.stop();
  assert.equal(listener, undefined);
});
