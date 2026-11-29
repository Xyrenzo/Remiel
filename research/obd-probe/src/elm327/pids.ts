/**
 * OBD-II Mode 01 PIDs used by Remiel, with formulas from
 * https://en.wikipedia.org/wiki/OBD-II_PIDs (SAE J1979). A, B = data bytes.
 */

export type TelemetryKey =
  | "speed_kmh"
  | "rpm"
  | "fuel_level_pct"
  | "coolant_c"
  | "engine_load_pct"
  | "fuel_rate_lph"
  | "maf_gps"
  | "throttle_pct"
  | "ecu_voltage_v"
  | "adapter_voltage_v";

export interface PidDef {
  key: TelemetryKey;
  /** Mode 01 PID number, or null for the adapter's ATRV. */
  pid: number | null;
  /** Command sent to the adapter. */
  cmd: string;
  /** Data bytes after the 2-byte "41 PID" prefix. */
  dataBytes: number;
  unit: string;
  label: string;
  decode: (d: number[]) => number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export const PIDS: readonly PidDef[] = [
  { key: "engine_load_pct", pid: 0x04, cmd: "0104", dataBytes: 1, unit: "%", label: "Calculated engine load", decode: ([a]) => r2((100 * a) / 255) },
  { key: "coolant_c", pid: 0x05, cmd: "0105", dataBytes: 1, unit: "°C", label: "Engine coolant temperature", decode: ([a]) => a - 40 },
  { key: "rpm", pid: 0x0c, cmd: "010C", dataBytes: 2, unit: "rpm", label: "Engine speed", decode: ([a, b]) => r2((256 * a + b) / 4) },
  { key: "speed_kmh", pid: 0x0d, cmd: "010D", dataBytes: 1, unit: "km/h", label: "Vehicle speed", decode: ([a]) => a },
  { key: "maf_gps", pid: 0x10, cmd: "0110", dataBytes: 2, unit: "g/s", label: "MAF air flow rate", decode: ([a, b]) => r2((256 * a + b) / 100) },
  { key: "throttle_pct", pid: 0x11, cmd: "0111", dataBytes: 1, unit: "%", label: "Throttle position", decode: ([a]) => r2((100 * a) / 255) },
  { key: "fuel_level_pct", pid: 0x2f, cmd: "012F", dataBytes: 1, unit: "%", label: "Fuel tank level input", decode: ([a]) => r2((100 * a) / 255) },
  { key: "ecu_voltage_v", pid: 0x42, cmd: "0142", dataBytes: 2, unit: "V", label: "Control module voltage", decode: ([a, b]) => r3((256 * a + b) / 1000) },
  { key: "fuel_rate_lph", pid: 0x5e, cmd: "015E", dataBytes: 2, unit: "L/h", label: "Engine fuel rate", decode: ([a, b]) => r2((256 * a + b) / 20) },
  // Not a PID: the adapter measures its own supply (OBD pin 16), not an ECU value.
  { key: "adapter_voltage_v", pid: null, cmd: "ATRV", dataBytes: 0, unit: "V", label: "Adapter input voltage (ATRV)", decode: () => Number.NaN },
];

export const ALL_KEYS: readonly TelemetryKey[] = PIDS.map((p) => p.key);

export const PID_BY_KEY: ReadonlyMap<TelemetryKey, PidDef> = new Map(PIDS.map((p) => [p.key, p]));
export const PID_BY_CMD: ReadonlyMap<string, PidDef> = new Map(PIDS.map((p) => [p.cmd, p]));

/** Parse an ATRV reply like "12.6V" or "12.63V". Returns null when it does not look like a voltage. */
export function parseAtrv(text: string): number | null {
  const m = /^(\d{1,2}(?:\.\d{1,3})?)\s*V$/i.exec(text.trim());
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------
// PID support bitmasks (0100, 0120, 0140, ... 01E0)
// ---------------------------------------------------------------------------

/** Support-query PIDs, each covering the next 32 PIDs. */
export const SUPPORT_BLOCKS: readonly number[] = [0x00, 0x20, 0x40, 0x60, 0x80, 0xa0, 0xc0, 0xe0];

/**
 * Decode the 4 data bytes of a "supported PIDs [base+1 .. base+0x20]" reply.
 * Bit A7 = PID base+1 ... bit D0 = PID base+0x20 (which itself means "next block supported").
 */
export function decodeSupportBitmask(base: number, data: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 32; i++) {
    const byte = data[i >> 3] ?? 0;
    if (byte & (0x80 >> (i & 7))) out.push(base + i + 1);
  }
  return out;
}

export function isPidSupported(supported: ReadonlySet<number>, pid: number): boolean {
  return supported.has(pid);
}
