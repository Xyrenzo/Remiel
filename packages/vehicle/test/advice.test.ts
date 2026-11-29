import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateVehicleAdvice, ManualProvider, type Reading, type TelemetryKey } from "../src/index.ts";

const now = 300_000;
function sample(key: TelemetryKey, value: number, ts = now): Reading {
  return { key, value, ts, unit: "", quality: "measured", source: "real_obd", cmd: null };
}

test("range uses smoothed fuel and measured consumption, ignoring idle and repeated readings", () => {
  const history = [50, 48, 49, 48, 49].map((level, i) => {
    const ts = now - (5 - i) * 1_000;
    return [sample("fuel_level_pct", level, ts), sample("fuel_rate_lph", 6, ts), sample("speed_kmh", 60, ts)];
  });
  history.push([sample("fuel_level_pct", 70), sample("fuel_rate_lph", 1), sample("speed_kmh", 0)]);
  const advice = evaluateVehicleAdvice(history, {
    nowMs: now, profile: { tankLitres: 60, consumptionLPer100Km: 12 }, distanceKm: 220,
  });
  assert.equal(advice.range.status, "inferred");
  if (advice.range.status !== "inferred") return;
  assert.equal(advice.range.method, "obd_fuel_rate");
  assert.equal(advice.range.consumptionLPer100Km, 10);
  assert.equal(advice.range.fuelLevelPct, 49);
  assert.equal(advice.range.remainingKm, 294);
  assert.ok(advice.range.planningKm < advice.range.intervalKm.lower);
  assert.ok(advice.range.intervalKm.upper > 294);
  assert.ok(advice.warnings.some(warning => warning.code === "range_shortfall"));
  assert.equal(evaluateVehicleAdvice(Array(7).fill(history[0]), {
    nowMs: now, profile: { tankLitres: 60 },
  }).range.status, "unknown");
});

test("manual range preserves entered zero and clears missing values", async () => {
  const provider = new ManualProvider({ wallClock: () => now });
  await provider.start();
  assert.throws(() => provider.set("fuel_level_pct", -1), RangeError);
  provider.set("fuel_level_pct", 0);
  const options = { nowMs: now + 86_400_000, profile: { fullRangeKm: 500 } };
  const advice = evaluateVehicleAdvice([Object.values(provider.latest())], options);
  assert.equal(advice.range.status, "inferred");
  if (advice.range.status === "inferred") assert.equal(advice.range.remainingKm, 0);
  assert.deepEqual(advice.warnings.map(w => w.code), ["low_fuel"]);
  provider.clear("fuel_level_pct");
  assert.equal(evaluateVehicleAdvice([Object.values(provider.latest())], options).range.status, "unknown");
  await provider.stop();
});

test("range is unknown for stale, future or newly missing fuel data", () => {
  const options = { nowMs: now, profile: { fullRangeKm: 500 } };
  for (const ts of [now - 15_001, now + 1]) {
    assert.equal(evaluateVehicleAdvice([[sample("fuel_level_pct", 50, ts)]], options).range.status, "unknown");
  }
  const missing: Reading = { ...sample("fuel_level_pct", 50), value: null, reason: "no_data" };
  assert.equal(evaluateVehicleAdvice([[sample("fuel_level_pct", 50, now - 1_000)], [missing]], options).range.status, "unknown");
});

test("telemetry warning rules and robust z-score report separate evidence", () => {
  const history = [85, 85, 86, 87, 88, 90].map((value, i) => [
    sample("coolant_c", value, now - (6 - i) * 1_000),
    sample("adapter_voltage_v", 14, now - (6 - i) * 1_000),
  ]);
  history.push([sample("coolant_c", 114), sample("adapter_voltage_v", 11), sample("rpm", 900)]);
  assert.deepEqual(evaluateVehicleAdvice(history, { nowMs: now }).warnings.map(w => [w.code, "key" in w && w.key]), [
    ["high_coolant", "coolant_c"], ["low_running_voltage", "adapter_voltage_v"],
    ["telemetry_outlier", "coolant_c"], ["telemetry_outlier", "adapter_voltage_v"],
  ]);
  const parked = [[sample("adapter_voltage_v", 11), sample("rpm", 0)]];
  assert.deepEqual(evaluateVehicleAdvice(parked, { nowMs: now }).warnings, []);
});
