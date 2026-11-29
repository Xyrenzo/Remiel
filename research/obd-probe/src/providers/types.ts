/**
 * Telemetry provider contract shared by RealObdProvider, ReplayTelemetryProvider
 * and ManualInputProvider. Pure types, no platform code.
 */

import type { TelemetryKey } from "../elm327/pids.ts";
import type { NullReason } from "../elm327/decode.ts";
import type { AdapterInfo } from "../elm327/init.ts";

export type { TelemetryKey, NullReason, AdapterInfo };

export type ProviderKind = "real_obd" | "replay" | "manual";
export type Support = "supported" | "unsupported" | "unknown";

interface ReadingBase {
  key: TelemetryKey;
  unit: string;
  source: ProviderKind;
  /** Wall clock (epoch ms) when the value was obtained (replay: when it was recorded). */
  ts: number;
  /** "010D", "ATRV", or null for manual input. */
  cmd: string | null;
  /** Raw adapter text, when there was one. */
  raw?: string;
}

/** A value, or an explicit null with a reason. Never a made-up number. */
export type Reading =
  | (ReadingBase & { value: number; quality: "measured" | "user_entered" })
  | (ReadingBase & { value: null; reason: NullReason; detail?: string });

export interface Capabilities {
  kind: ProviderKind;
  /** Values change over time without user action. */
  live: boolean;
  /** Recorded from a simulator / generated, not a real car. */
  synthetic: boolean;
  keys: Record<TelemetryKey, Support>;
  dtc: Support;
  vin: Support;
  adapter: AdapterInfo | null;
}

export type StartResult =
  | { ok: true; capabilities: Capabilities }
  | { ok: false; error: string; capabilities: Capabilities };

export type DtcReport =
  | { stored: string[]; pending: string[] | null }
  | { stored: null; pending: null; reason: NullReason; detail?: string };

export type VinResult = { vin: string; valid: boolean } | { vin: null; reason: NullReason; detail?: string };

export type ProviderStatus =
  | { type: "connected"; adapter: AdapterInfo | null }
  | { type: "degraded"; consecutiveFailures: number }
  | { type: "reinitialized" }
  | { type: "disconnected"; error: string }
  | { type: "ended" };

export interface TelemetryProvider {
  readonly kind: ProviderKind;
  start(): Promise<StartResult>;
  stop(): Promise<void>;
  capabilities(): Capabilities;
  /** Receives one batch per poll cycle (live/replay) or per change (manual). Returns unsubscribe. */
  subscribe(cb: (batch: Reading[]) => void): () => void;
  /** Most recent reading per key. */
  latest(): Partial<Record<TelemetryKey, Reading>>;
  onStatus?(cb: (s: ProviderStatus) => void): () => void;
  readDtcs?(): Promise<DtcReport>;
  readVin?(): Promise<VinResult>;
}

/** One line of a transcript / replay file (JSONL). */
export interface TranscriptEntry {
  /** ms since the start of the recording (monotonic). */
  t_ms: number;
  phase: "init" | "discover" | "poll" | "dtc" | "vin" | "other";
  /** Poll cycle number, null outside polling. */
  cycle: number | null;
  cmd: string;
  /** Exactly what the adapter sent, prompt included. */
  raw: string;
  status: string;
  pid: string | null;
  key: TelemetryKey | null;
  value: number | string | string[] | number[] | null;
  unit: string | null;
  reason?: NullReason;
  detail?: string;
  /** Round-trip time of this command. */
  ms: number;
  /** Raw replaced (e.g. VIN serial masked); replay verification skips it. */
  redacted?: boolean;
}

export interface TranscriptHeader {
  type: "header";
  format: "remiel-obd-transcript";
  version: 1;
  synthetic: boolean;
  recorded_at: string;
  tool: string;
  transport: string;
  headers: boolean;
  note?: string;
}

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
