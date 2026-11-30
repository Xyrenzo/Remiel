// The vehicle screen's session against the package's ELM327 simulator behind a model of the Android
// ObdTransport plugin. The model applies the same exact-match allow-list as ObdTransportPlugin.kt.
// No adapter or car is involved.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { MobileObdPlugin } from "@remiel/contracts/mobile-bridge";
import { FakeElm327 } from "@remiel/vehicle/sim";
import { adviceFor, createVehicleSession, latestReadings } from "../domain/vehicle-session.ts";
import type { VehicleFrame, VehicleSession } from "../domain/vehicle-session.ts";
import { emptyProfile, rangeProfile } from "../domain/vehicle-profile.ts";
// @ts-expect-error: plain JavaScript build step without type declarations.
import { obdPolicy } from "../../plugins/obd-policy.mjs";

const policy = new Set((obdPolicy as () => string[])());
const recording = readFileSync(new URL("../data/obd-replay.synthetic.jsonl", import.meta.url), "utf8");

function nativeModel(fake: FakeElm327) {
  const writes: string[] = [];
  let closed = 0;
  const plugin: MobileObdPlugin = {
    getBondedDevices: async () => ({ devices: [] }),
    scan: async () => ({ devices: [] }),
    open: async () => {},
    async write({ ascii }) {
      const command = ascii.replace(/\r$/, "").toUpperCase();
      assert.ok(ascii.endsWith("\r") && policy.has(command), `native policy rejects ${JSON.stringify(ascii)}`);
      writes.push(command);
      await fake.write({ ascii });
    },
    async readUntil(options) {
      const reply = await fake.readUntil(options);
      if (reply) return reply;
      await fake.close();
      throw Object.assign(new Error("OBD read timed out"), { code: "OBD_ERROR" });
    },
    async close() {
      closed += 1;
      await fake.close();
    },
  };
  return { plugin, writes, closed: () => closed };
}

function until(session: VehicleSession, done: (frame: VehicleFrame) => boolean, timeoutMs = 8_000) {
  return new Promise<VehicleFrame>((resolve, reject) => {
    if (done(session.frame())) return resolve(session.frame());
    const timer = setTimeout(() => reject(new Error(`timed out in ${JSON.stringify(session.frame().link)}`)), timeoutMs);
    const stop = session.subscribe(frame => {
      if (!done(frame)) return;
      clearTimeout(timer);
      stop();
      resolve(frame);
    });
  });
}

const spp = { kind: "spp", address: "00:00:00:00:00:00" } as const;

test("the native allow-list is read-only and the build refuses a widened one", () => {
  assert.ok(policy.size > 200);
  for (const needed of ["ATZ", "ATE0", "ATSP0", "ATRV", "010D", "012F", "0105", "0111", "0100", "0902"]) assert.ok(policy.has(needed), needed);
  for (const command of policy) assert.match(command, /^(AT|01|09)/);
  for (const forbidden of ["03", "04", "07", "08", "0904", "1003", "1101", "14FFFFFF", "2E0000", "3101", "ATMA", "ATSH7E0", "ATPP", "ATSP6", ""]) {
    assert.ok(!policy.has(forbidden), forbidden);
    assert.throws(() => (obdPolicy as (list: string[]) => string[])([forbidden]), /read-only/);
  }
});

test("adapter session: live read-only telemetry, advice, release keeps the last sample", async () => {
  const fake = new FakeElm327({ latencyMs: 1, chunked: true, scenario: "drive" });
  const native = nativeModel(fake);
  const session = createVehicleSession({ pollMs: 20 });
  await session.connect(native.plugin, spp);
  const frame = await until(session, next => (next.sample?.history.length ?? 0) >= 2);
  assert.equal(frame.link, "connected");
  assert.equal(frame.mode, "adapter");
  assert.equal(typeof latestReadings(frame.sample).fuel_level_pct?.value, "number");
  const advice = adviceFor(frame.sample!, rangeProfile(emptyProfile, 600), 1_000, Date.now());
  assert.equal(advice.range.status, "inferred");
  assert.ok(advice.warnings.some(warning => warning.code === "range_shortfall"));

  await session.disconnect();
  assert.equal(session.frame().link, "idle");
  assert.equal(fake.closed, true);
  assert.ok(session.frame().sample, "the planner keeps the last sample");
  // Judged later, the same sample is stale: no range is claimed from it.
  const later = adviceFor(session.frame().sample!, rangeProfile(emptyProfile, 600), null, Date.now() + 120_000);
  assert.equal(later.range.status, "unknown");
  const sent = native.writes.length;
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(native.writes.length, sent, "nothing is written after release");
  assert.deepEqual(fake.dangerous, []);
  assert.equal(fake.interrupts, 0);
});

test("adapter session: a native read timeout ends the session; a reconnect needs a new link", async () => {
  const fake = new FakeElm327({ latencyMs: 1, silent: ["010D"] });
  const native = nativeModel(fake);
  const session = createVehicleSession({ pollMs: 20, pidTimeoutMs: 30 });
  await session.connect(native.plugin, spp);
  const frame = await until(session, next => next.link === "disconnected");
  assert.ok(frame.error);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(native.writes.at(-1), "010D");
  assert.equal(fake.closed, true);
});

test("adapter session: ignition off and a refused connection are reported, not invented", async () => {
  const off = nativeModel(new FakeElm327({ latencyMs: 1, ignitionOff: true }));
  const session = createVehicleSession({ pollMs: 20 });
  await session.connect(off.plugin, spp);
  assert.equal(session.frame().link, "disconnected");
  assert.match(session.frame().error!, /vehicle not responding/);
  assert.equal(session.frame().sample, null);
  assert.ok(off.closed() >= 1);

  await session.connect({ ...off.plugin, open: async () => { throw new Error("Bluetooth disabled"); } }, spp);
  assert.equal(session.frame().error, "Bluetooth disabled");
});

test("switching source or disconnecting during a connect releases the adapter", async () => {
  for (const delayMs of [0, 30]) {
    const fake = new FakeElm327({ latencyMs: 5 });
    const native = nativeModel(fake);
    const session = createVehicleSession({ pollMs: 20 });
    const connecting = session.connect(native.plugin, spp);
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    await session.select("manual");
    await connecting;
    const sent = native.writes.length;
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(session.frame().mode, "manual", String(delayMs));
    assert.equal(session.frame().sample, null);
    assert.equal(native.writes.length, sent, "nothing is written after the switch");
    if (delayMs) assert.equal(fake.closed, true);
  }
  const fake = new FakeElm327({ latencyMs: 5 });
  const session = createVehicleSession({ pollMs: 20 });
  const connecting = session.connect(nativeModel(fake).plugin, spp);
  await new Promise(resolve => setTimeout(resolve, 20));
  await session.disconnect();
  await connecting;
  assert.equal(session.frame().link, "idle");
  assert.equal(fake.closed, true);
});

test("bundled replay: synthetic, verified against its raw replies, dynamic consumption, history reset on loop", async () => {
  const session = createVehicleSession();
  await session.loadReplay(recording);
  let frame = session.frame();
  assert.equal(frame.error, null);
  assert.equal(frame.synthetic, true);
  assert.deepEqual(frame.replay, { position: 1, total: 12, mismatches: 0 });
  for (let step = 1; step < 12; step += 1) session.nextReplay();
  frame = session.frame();
  assert.equal(frame.replay!.position, 12);
  const advice = adviceFor(frame.sample!, rangeProfile({ ...emptyProfile, tank: "70" }, null), null, Date.now());
  assert.equal(advice.range.status === "inferred" && advice.range.method, "obd_fuel_rate");
  session.nextReplay();
  assert.equal(session.frame().replay!.position, 1);
  assert.equal(session.frame().sample!.history.length, 1);

  await session.loadReplay("not a transcript");
  assert.ok(session.frame().error);
  assert.equal(session.frame().sample, null);
});

test("manual input: low fuel warning, cleared value, out-of-range rejection", async () => {
  const session = createVehicleSession();
  assert.equal(await session.setManualFuel(10), true);
  const advice = adviceFor(session.frame().sample!, rangeProfile(emptyProfile, 400), 90, Date.now() + 3_600_000);
  assert.deepEqual(advice.warnings.map(warning => warning.code), ["low_fuel", "range_shortfall"]);
  assert.equal(advice.range.status === "inferred" && advice.range.method, "entered_full_range");
  assert.equal(await session.setManualFuel(null), true);
  assert.equal(session.frame().sample, null);
  assert.equal(await session.setManualFuel(150), false);
  assert.equal(session.frame().sample, null);
});
