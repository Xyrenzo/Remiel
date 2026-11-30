// Records the bundled replay of the vehicle screen from the @remiel/vehicle ELM327 simulator.
// The result is SYNTHETIC (no car was involved) and says so in its header.
//   node apps/mobile/plugins/make-obd-replay.mjs
import { writeFile } from 'node:fs/promises';
import { RealObdProvider, toJsonlLine } from '../../../packages/vehicle/src/index.ts';
import { DEFAULT_PROFILE, FakeElm327 } from '../../../packages/vehicle/src/sim/fake-elm327.ts';

const STEP_MS = 4_000;
const CYCLES = 12;
const keys = ['speed_kmh', 'rpm', 'fuel_level_pct', 'coolant_c', 'ecu_voltage_v', 'fuel_rate_lph'];
let clock = 0;
const fake = new FakeElm327({
  scenario: 'drive', latencyMs: 1, seed: 7, now: () => clock,
  profile: { supportedPids: [...DEFAULT_PROFILE.supportedPids, 0x5e] },
});
const lines = [toJsonlLine({
  type: 'header', format: 'remiel-obd-transcript', version: 1, synthetic: true,
  recorded_at: '2026-11-29T10:00:00+05:00', tool: 'apps/mobile/plugins/make-obd-replay.mjs',
  transport: 'fake-elm327 (simulated vehicle)', headers: false, keys,
  note: 'Simulator output. No vehicle or adapter was involved.',
})];
const provider = new RealObdProvider(fake, {
  keys, synthetic: true, clock: { now: () => clock }, wallClock: () => clock,
  // Round-trip times depend on the desktop timer, so they are written as 0.
  onTranscript: entry => lines.push(toJsonlLine({ ...entry, t_ms: clock, ms: 0 })),
});
const started = await provider.connect();
if (!started.ok) throw new Error(started.error);
for (let cycle = 0; cycle < CYCLES; cycle += 1) {
  clock += STEP_MS;
  await provider.pollOnce();
}
await provider.stop();
if (fake.dangerous.length) throw new Error(`forbidden command reached the simulator: ${fake.dangerous}`);
await writeFile(new URL('../src/data/obd-replay.synthetic.jsonl', import.meta.url), lines.join(''));
console.log(`${lines.length - 1} exchanges, ${CYCLES} poll cycles`);
