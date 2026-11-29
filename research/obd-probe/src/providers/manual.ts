/**
 * Values typed by the user (e.g. fuel gauge reading when the car does not
 * report PID 012F). A key the user has not entered is null/"not_entered", never 0.
 */

import { PID_BY_KEY, type TelemetryKey } from "../elm327/pids.ts";
import {
  emptyKeySupport,
  type Capabilities,
  type Reading,
  type StartResult,
  type TelemetryProvider,
} from "./types.ts";

/** Plausible ranges; values outside are rejected rather than clamped. */
export const MANUAL_RANGES: Readonly<Record<TelemetryKey, [number, number]>> = {
  speed_kmh: [0, 255],
  rpm: [0, 16383.75],
  fuel_level_pct: [0, 100],
  coolant_c: [-40, 215],
  engine_load_pct: [0, 100],
  fuel_rate_lph: [0, 3276.75],
  maf_gps: [0, 655.35],
  throttle_pct: [0, 100],
  ecu_voltage_v: [0, 65.535],
  adapter_voltage_v: [0, 30],
};

export interface ManualOptions {
  /** Keys the UI offers for manual entry. Default: fuel level only. */
  keys?: TelemetryKey[];
  wallClock?: () => number;
}

export class ManualInputProvider implements TelemetryProvider {
  readonly kind = "manual" as const;
  readonly #keys: TelemetryKey[];
  readonly #now: () => number;
  #values = new Map<TelemetryKey, { value: number; ts: number }>();
  readonly #subs = new Set<(b: Reading[]) => void>();
  #started = false;

  constructor(opts: ManualOptions = {}) {
    this.#keys = opts.keys ?? ["fuel_level_pct"];
    this.#now = opts.wallClock ?? Date.now;
  }

  async start(): Promise<StartResult> {
    this.#started = true;
    this.#emit();
    return { ok: true, capabilities: this.capabilities() };
  }

  async stop(): Promise<void> {
    this.#started = false;
  }

  capabilities(): Capabilities {
    const keys = emptyKeySupport("unsupported");
    for (const k of this.#keys) keys[k] = "supported";
    return { kind: "manual", live: false, synthetic: false, keys, dtc: "unsupported", vin: "unsupported", adapter: null };
  }

  /** Throws RangeError for keys not offered, non-finite or out-of-range values. */
  set(key: TelemetryKey, value: number): Reading {
    if (!this.#keys.includes(key)) throw new RangeError(`manual entry not enabled for ${key}`);
    if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`${key}: not a finite number`);
    const [min, max] = MANUAL_RANGES[key];
    if (value < min || value > max) throw new RangeError(`${key}: ${value} outside [${min}, ${max}]`);
    this.#values.set(key, { value, ts: this.#now() });
    this.#emit();
    return this.#reading(key);
  }

  clear(key: TelemetryKey): void {
    this.#values.delete(key);
    this.#emit();
  }

  subscribe(cb: (batch: Reading[]) => void): () => void {
    this.#subs.add(cb);
    return () => this.#subs.delete(cb);
  }

  latest(): Partial<Record<TelemetryKey, Reading>> {
    const out: Partial<Record<TelemetryKey, Reading>> = {};
    for (const k of this.#keys) out[k] = this.#reading(k);
    return out;
  }

  #reading(key: TelemetryKey): Reading {
    const unit = PID_BY_KEY.get(key)!.unit;
    const v = this.#values.get(key);
    if (!v) return { key, unit, source: "manual", ts: this.#now(), cmd: null, value: null, reason: "not_entered" };
    return { key, unit, source: "manual", ts: v.ts, cmd: null, value: v.value, quality: "user_entered" };
  }

  #emit(): void {
    if (!this.#started) return;
    const batch = this.#keys.map((k) => this.#reading(k));
    for (const cb of this.#subs) cb(batch);
  }
}
