import type { Support, TelemetryKey } from "../../../contracts/src/vehicle.ts";

export type * from "../../../contracts/src/vehicle.ts";

export function emptyKeySupport(value: Support): Record<TelemetryKey, Support> {
  return {
    speed_kmh: value,
    rpm: value,
    fuel_level_pct: value,
    coolant_c: value,
    engine_load_pct: value,
    fuel_rate_lph: value,
    maf_gps: value,
    throttle_pct: value,
    ecu_voltage_v: value,
    adapter_voltage_v: value,
  };
}
