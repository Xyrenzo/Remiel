import { test } from "node:test";
import assert from "node:assert/strict";
import type { MobileObdPlugin } from "../../contracts/src/mobile-bridge.ts";
import { ELM327_ALLOWED_COMMANDS, openMobileObdTransport, RealObdProvider } from "../src/index.ts";
import { FakeElm327 } from "../src/sim/fake-elm327.ts";

const connection = { kind: "spp", address: "fake" } as const;

function pluginFor(fake: FakeElm327): MobileObdPlugin {
  const nativePolicy = new Set(ELM327_ALLOWED_COMMANDS);
  return {
    async getBondedDevices() { return { devices: [] }; },
    async scan() { return { devices: [] }; },
    async open(options) { assert.deepEqual(options, connection); },
    async write({ ascii }) {
      assert.ok(ascii.endsWith("\r"));
      assert.ok(nativePolicy.has(ascii.slice(0, -1)), ascii);
      await fake.write({ ascii });
    },
    async readUntil(options) {
      const reply = await fake.readUntil(options);
      if (reply) return reply;
      await fake.close();
      throw { code: "OBD_ERROR", message: "OBD read timed out" };
    },
    close: () => fake.close(),
  };
}

test("vehicle provider reads the simulator through the mobile plugin interface", async () => {
  const fake = new FakeElm327({ latencyMs: 1, chunked: true });
  const live = new RealObdProvider(await openMobileObdTransport(pluginFor(fake), connection), {
    keys: ["fuel_level_pct", "throttle_pct", "fuel_rate_lph"], synthetic: true,
  });
  try {
    assert.equal((await live.connect()).ok, true);
    const batch = await live.pollOnce();
    assert.equal(typeof batch.find(r => r.key === "fuel_level_pct")?.value, "number");
    assert.ok(fake.received.includes("0111"));
    assert.ok(!fake.received.includes("015E"));
    assert.equal(fake.interrupts, 0);
  } finally {
    await live.stop();
  }
  assert.equal(fake.closed, true);
});

test("a native timeout is recorded and no more bytes are sent to the disconnected adapter", async () => {
  const fake = new FakeElm327({ latencyMs: 1, silent: ["010D"] });
  const live = new RealObdProvider(await openMobileObdTransport(pluginFor(fake), connection), {
    keys: ["speed_kmh", "fuel_level_pct"], pidTimeoutMs: 25,
  });
  try {
    assert.equal((await live.connect()).ok, true);
    const batch = await live.pollOnce();
    assert.deepEqual(batch.map(r => "reason" in r && r.reason), ["timeout", "error"]);
    assert.equal(fake.received.at(-1), "010D");
    assert.equal(fake.closed, true);
  } finally {
    await live.stop();
  }
});
