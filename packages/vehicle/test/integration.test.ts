/**
 * End-to-end against the fake ELM327: init, PID discovery, polling, VIN,
 * transcript -> replay round-trip, and the fake's independent safety tripwire.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeElm327 } from "../src/sim/fake-elm327.ts";
import { RealObdProvider } from "../src/providers/real-obd.ts";
import { ReplayObdProvider } from "../src/providers/replay.ts";
import { toJsonlLine } from "../src/providers/transcript.ts";
import type { Reading, TranscriptEntry, TranscriptHeader } from "../src/providers/types.ts";

const header = (headers: boolean): TranscriptHeader => ({
  type: "header",
  format: "remiel-obd-transcript",
  version: 1,
  synthetic: true,
  recorded_at: "2026-11-28T00:00:00.000Z",
  tool: "integration-test",
  transport: "fake",
  headers,
});

async function record(opts: { headers: boolean; protocol?: "6" | "7" | "3"; cycles: number }) {
  const fake = new FakeElm327({ latencyMs: 1, chunked: true, seed: 3, profile: opts.protocol ? { protocol: opts.protocol } : {} });
  const entries: TranscriptEntry[] = [];
  const p = new RealObdProvider(fake, { headers: opts.headers, synthetic: true, onTranscript: (e) => entries.push(e) });
  const start = await p.connect();
  const live: Reading[][] = [];
  for (let i = 0; i < opts.cycles; i++) live.push(await p.pollOnce());
  const vin = await p.readVin();
  await p.stop();
  const jsonl = toJsonlLine(header(opts.headers)) + entries.map((e) => toJsonlLine(e)).join("");
  return { fake, p, start, live, vin, entries, jsonl };
}

const strip = (b: Reading[]) => [...b].sort((x, y) => x.key.localeCompare(y.key)).map((r) => ({ key: r.key, value: r.value, reason: "reason" in r ? r.reason : undefined }));

for (const [name, headers, protocol] of [
  ["CAN 11-bit, headers off", false, "6"],
  ["CAN 11-bit, headers on", true, "6"],
  ["CAN 29-bit, headers on", true, "7"],
  ["ISO 9141-2, headers off", false, "3"],
] as const) {
  test(`fake ELM327 end-to-end + replay round-trip (${name})`, async () => {
    const r = await record({ headers, protocol, cycles: 3 });
    assert.equal(r.start.ok, true, JSON.stringify(r.start));

    // Unsupported PID (0x5E not in the fake profile) -> null with reason, never a number.
    for (const batch of r.live) {
      const fr = batch.find((x) => x.key === "fuel_rate_lph")!;
      assert.equal(fr.value, null);
      assert.equal("reason" in fr && fr.reason, "unsupported");
      const rpm = batch.find((x) => x.key === "rpm")!;
      assert.equal(typeof rpm.value, "number");
    }
    assert.equal(r.start.capabilities.dtc, "unsupported");
    assert.equal(r.vin.vin, "1D4GP00R55B123456");

    // Read-only proof: the fake's own tripwire saw nothing dangerous, and every
    // command it received is in the documented read-only set.
    assert.deepEqual(r.fake.dangerous, []);
    for (const c of r.fake.received) {
      assert.match(c.replace(/\s/g, "").toUpperCase(), /^(AT(Z|E0|L0|S0|H[01]|SP0|DPN|RV|I|@1|AT[0-2]|ST[0-9A-F]{2})|01[0-9A-F]{2}|09[0-9A-F]{2})$/, c);
    }

    // Replay: same file, same values, same supported set, same VIN.
    const rp = ReplayObdProvider.fromJsonl(r.jsonl, { speed: Number.POSITIVE_INFINITY });
    assert.equal(rp.transcript.errors.length, 0);
    const v = rp.verify();
    assert.equal(v.ok, true, JSON.stringify(v.mismatches.slice(0, 3)));
    assert.deepEqual(rp.replayAll().map(strip), r.live.map(strip));

    assert.equal((await rp.readVin()).vin, "1D4GP00R55B123456");
  });
}

test("ignition off: UNABLE TO CONNECT is reported, no values invented", async () => {
  const fake = new FakeElm327({ latencyMs: 1, ignitionOff: true });
  const p = new RealObdProvider(fake, { synthetic: true, searchTimeoutMs: 2000 });
  const start = await p.connect();
  assert.equal(start.ok, false);
  assert.match(start.ok ? "" : start.error, /UNABLE TO CONNECT|not responding/i);
  const batch = await p.pollOnce();
  for (const r of batch.filter((x) => x.key !== "adapter_voltage_v")) assert.equal(r.value, null, r.key);
  await p.stop();
  assert.deepEqual(fake.dangerous, []);
});

test("silent PID -> timeout reason, provider keeps going", async () => {
  const fake = new FakeElm327({ latencyMs: 1, silent: ["010D"] });
  const p = new RealObdProvider(fake, { synthetic: true, pidTimeoutMs: 150 });
  assert.equal((await p.connect()).ok, true);
  const batch = await p.pollOnce();
  const sp = batch.find((x) => x.key === "speed_kmh")!;
  assert.equal(sp.value, null);
  assert.equal("reason" in sp && sp.reason, "timeout");
  assert.equal(typeof batch.find((x) => x.key === "rpm")!.value, "number");
  await p.stop();
});

test("legacy recorded DTCs can be replayed and changed fixture values fail verification", async () => {
  const recorded: TranscriptEntry = {
    phase: "dtc", cycle: null, t_ms: 0, cmd: "03", raw: "43010133\r>", status: "ok",
    pid: "03", key: null, value: ["P0133"], unit: null, ms: 10,
  };
  const jsonl = toJsonlLine(header(false));
  const original = ReplayObdProvider.fromJsonl(jsonl + toJsonlLine(recorded));
  assert.equal(original.verify().ok, true);
  assert.deepEqual((await original.readDtcs()).stored, ["P0133"]);
  const changed = ReplayObdProvider.fromJsonl(jsonl + toJsonlLine({ ...recorded, value: ["P0420"] }));
  assert.equal(changed.verify().ok, false);
  assert.deepEqual((await changed.readDtcs()).stored, ["P0133"]);
});
