import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createPspServer } from "../../../psp-server/src/http.ts";
import { PspService } from "../../../psp-server/src/service.ts";
import { syntheticReachability } from "../../../psp-server/src/zone.ts";
import { createSimulatorCheckIn, PspRefusal, simulatorOrigin } from "../domain/psp-provider.ts";
import type { SimulatorTransport } from "../domain/psp-provider.ts";
import { atUtcPlus5 } from "../domain/trip.ts";
import { demoTrip } from "./t001.ts";

const direct: SimulatorTransport = async request => {
  const response = await fetch(request.url, {
    method: request.method, headers: request.headers, body: request.body ? JSON.stringify(request.body) : undefined,
  });
  return { status: response.status, body: await response.json() };
};

test("only local simulator addresses are accepted", () => {
  assert.equal(simulatorOrigin("http://10.0.2.2:8787/x"), "http://10.0.2.2:8787");
  assert.equal(simulatorOrigin("http://192.168.1.5:8787"), "http://192.168.1.5:8787");
  for (const bad of ["https://example.com", "http://8.8.8.8", "ftp://127.0.0.1", "nonsense", "http://127.0.0.1.evil.test"]) {
    assert.equal(simulatorOrigin(bad), null, bad);
  }
});

test("check-in against the PSP simulator: ACK state, offline change, alert and safety PIN", async () => {
  const dir = mkdtempSync(join(tmpdir(), "remiel-ui-psp-"));
  let now = Date.parse("2026-11-28T14:00:00+05:00");
  const service = new PspService({
    dbPath: join(dir, "psp.sqlite"), secret: randomBytes(32).toString("hex"),
    operatorToken: randomBytes(32).toString("hex"), now: () => now, reachable: syntheticReachability,
    defaultGraceSeconds: 3_600, completedRetentionSeconds: 7 * 86_400, alertRetentionSeconds: 30 * 86_400,
  });
  const server = createPspServer(service, 10);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let offline = false;
  const client = createSimulatorCheckIn({
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    transport: request => offline ? Promise.reject(new Error("offline")) : direct(request),
    now: () => now,
  });
  try {
    const armed = await client.register({
      trip: demoTrip, deadline: "2026-11-28T17:00:00+05:00", graceMin: 60, testContact: "Family", pin: "4821",
    });
    assert.equal(armed.phase, "armed");
    assert.equal(armed.pendingAt, null);
    assert.equal(armed.graceMin, 60);
    assert.equal(armed.alertAt, "2026-11-28T18:00:00+05:00");

    offline = true;
    const requested = "2026-11-28T18:30:00+05:00";
    const pending = await client.requestChange(requested);
    assert.equal(pending.pendingAt, requested, "the change is shown as unacknowledged");
    assert.equal(pending.confirmedAt, "2026-11-28T17:00:00+05:00", "the old deadline stays in force");
    offline = false;
    const acknowledged = await client.getState();
    assert.equal(acknowledged.pendingAt, null);
    assert.equal(acknowledged.confirmedAt, requested);

    now = Date.parse(acknowledged.alertAt!) + 60_000;
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal((await client.getState()).phase, "alert");
    await assert.rejects(client.confirm("0000"), (error: unknown) => error instanceof PspRefusal && error.code === "invalid_pin");
    assert.equal((await client.getState()).phase, "alert");
    assert.equal((await client.confirm("4821")).phase, "safe");
    assert.equal(atUtcPlus5(now).endsWith("+05:00"), true);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    service.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
