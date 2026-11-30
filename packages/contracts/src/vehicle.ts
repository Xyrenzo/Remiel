// Owner: VEHICLE (S9). Also consumed by MOBILE-INT.
import type { MobileObdPlugin } from "./mobile-bridge.ts";

/** An open ELM327 byte stream carrying ASCII. Only the validated session writes to it. */
export interface ObdTransport extends Pick<MobileObdPlugin, "write" | "close"> {
  /**
   * Returns a complete reply including the delimiter, or null on timeout.
   * On timeout, discard the failed exchange before accepting another write,
   * or reject further writes until a new connection is opened.
   */
  readUntil(options: { delimiter: string; timeoutMs: number }): Promise<{ ascii: string } | null>;
  readonly description?: string;
}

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

export type NullReason =
  | "unsupported" // vehicle (support bitmask) or adapter ("?") does not support it
  | "no_data" // NO DATA: asked, nothing came back
  | "timeout" // no prompt within the application timeout
  | "error" // bus/adapter error or malformed reply
  | "not_entered"; // manual provider: the user has not typed a value

export interface ProtocolInfo {
  /** Raw ATDPN reply, e.g. "A6". */
  dpn: string;
  /** "A" prefix: chosen by automatic search. */
  auto: boolean;
  /** Protocol number 0-9, A-C. */
  number: string;
  name: string;
  isCan: boolean | null;
  canIdBits: 11 | 29 | null;
}

export interface AdapterInfo {
  /** Text after ATZ, e.g. "ELM327 v1.5". Clones often lie about the version. */
  banner: string | null;
  ati: string | null;
  /** AT@1 device description; many clones answer "?" (null here). */
  at1: string | null;
  /** Adapter input voltage from ATRV during init. */
  voltage: number | null;
  /** AT commands answered with "?" (clone capability gaps). */
  unsupportedAt: string[];
  headers: boolean;
  /** 0100 reached an ECU. false = ignition off / no protocol / wrong car port. */
  vehicleConnected: boolean;
  /** Why the vehicle did not connect ("UNABLE TO CONNECT", "NO DATA", "timeout"...). */
  vehicleError: string | null;
  protocol: ProtocolInfo | null;
}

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
  keys?: TelemetryKey[];
  note?: string;
}

export interface VehicleRangeProfile {
  tankLitres?: number | null;
  consumptionLPer100Km?: number | null;
  fullRangeKm?: number | null;
}

interface VehicleEstimateBase {
  source: ProviderKind;
  confidence: "low" | "medium";
  status: "inferred";
}

export type VehicleRangeEstimate =
  | (VehicleEstimateBase & {
      method: "obd_fuel_rate" | "entered_consumption" | "entered_full_range";
      fuelLevelPct: number;
      consumptionLPer100Km: number | null;
      remainingKm: number;
      /** Planning interval using ±15% consumption. This is not a confidence interval. */
      intervalKm: { lower: number; upper: number };
      /** Lower end of the interval after deducting a 20% planning reserve. */
      planningKm: number;
    })
  | {
      status: "unknown";
      source: ProviderKind | null;
      method: null;
      confidence: null;
      reason: "fuel_level_unavailable" | "range_profile_unavailable";
    };

export type VehicleWarning =
  | {
      code: "low_fuel" | "high_coolant" | "low_running_voltage" | "telemetry_outlier";
      severity: "caution";
      key: TelemetryKey;
      value: number;
      source: ProviderKind;
    }
  | {
      code: "range_shortfall";
      severity: "caution";
      source: ProviderKind;
      planningKm: number;
      distanceKm: number;
    };

export interface VehicleAdvice {
  range: VehicleRangeEstimate;
  warnings: VehicleWarning[];
}

export interface VehicleAdviceOptions {
  nowMs: number;
  profile?: VehicleRangeProfile;
  /** Distance of a planned leg or the distance to the next available fuel stop. */
  distanceKm?: number | null;
}
