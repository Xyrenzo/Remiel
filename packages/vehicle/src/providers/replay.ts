/**
 * Replays a transcript JSONL. Values are re-decoded from `raw` with the same
 * decoder the live provider uses; the recorded `value` is only used to verify.
 */

import { ALL_KEYS, PID_BY_KEY, type TelemetryKey } from "../elm327/pids.ts";
import { parseTranscript, redecode, verifyTranscript, type ParsedTranscript, type VerifyResult } from "./transcript.ts";
import {
  emptyKeySupport,
  type Capabilities,
  type DtcReport,
  type ProviderStatus,
  type Reading,
  type StartResult,
  type TelemetryProvider,
  type VinResult,
} from "./types.ts";

export interface ReplayOptions {
  /** 1 = real time, 10 = ten times faster. Infinity = as fast as timers allow. */
  speed?: number;
  loop?: boolean;
}

interface Batch {
  t_ms: number;
  readings: Reading[];
}

export class ReplayObdProvider implements TelemetryProvider {
  readonly kind = "replay" as const;
  readonly transcript: ParsedTranscript;
  readonly #opts: Required<ReplayOptions>;
  readonly #batches: Batch[];
  readonly #caps: Capabilities;
  readonly #dtc: DtcReport;
  readonly #vin: VinResult;
  #latest: Partial<Record<TelemetryKey, Reading>> = {};
  readonly #subs = new Set<(b: Reading[]) => void>();
  readonly #statusSubs = new Set<(s: ProviderStatus) => void>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #running = false;
  #resolveDone: () => void = () => undefined;
  readonly done: Promise<void>;

  constructor(source: string | ParsedTranscript, opts: ReplayOptions = {}) {
    this.transcript = typeof source === "string" ? parseTranscript(source) : source;
    if (!(opts.speed === undefined || opts.speed > 0)) throw new RangeError("replay speed must be positive");
    this.#opts = { speed: opts.speed ?? 1, loop: opts.loop ?? false };
    const built = build(this.transcript);
    this.#batches = built.batches;
    this.#caps = built.caps;
    this.#dtc = built.dtc;
    this.#vin = built.vin;
    this.done = new Promise((r) => (this.#resolveDone = r));
  }

  static fromJsonl(text: string, opts?: ReplayOptions): ReplayObdProvider {
    return new ReplayObdProvider(text, opts);
  }

  verify(): VerifyResult {
    return verifyTranscript(this.transcript);
  }

  /** All poll batches at once, no timers (tests, analysis). */
  replayAll(): Reading[][] {
    return this.#batches.map((b) => b.readings);
  }

  async start(): Promise<StartResult> {
    if (this.transcript.errors.length) {
      return { ok: false, error: "invalid transcript", capabilities: this.#caps };
    }
    if (this.#running) return { ok: true, capabilities: this.#caps };
    if (this.#batches.length === 0) {
      return { ok: false, error: "transcript has no poll cycles", capabilities: this.#caps };
    }
    this.#running = true;
    this.#schedule(0);
    return { ok: true, capabilities: this.#caps };
  }

  async stop(): Promise<void> {
    this.#running = false;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#resolveDone();
  }

  capabilities(): Capabilities {
    return this.#caps;
  }

  latest(): Partial<Record<TelemetryKey, Reading>> {
    return { ...this.#latest };
  }

  subscribe(cb: (batch: Reading[]) => void): () => void {
    this.#subs.add(cb);
    return () => this.#subs.delete(cb);
  }

  onStatus(cb: (s: ProviderStatus) => void): () => void {
    this.#statusSubs.add(cb);
    return () => this.#statusSubs.delete(cb);
  }

  async readDtcs(): Promise<DtcReport> {
    return this.#dtc;
  }

  async readVin(): Promise<VinResult> {
    return this.#vin;
  }

  #schedule(i: number): void {
    if (!this.#running) return;
    const batch = this.#batches[i];
    if (!batch) {
      if (this.#opts.loop) return this.#schedule(0);
      this.#running = false;
      for (const cb of this.#statusSubs) cb({ type: "ended" });
      this.#resolveDone();
      return;
    }
    const prevT = this.#batches[i - 1]?.t_ms ?? batch.t_ms;
    const delay = Number.isFinite(this.#opts.speed) ? Math.max(0, (batch.t_ms - prevT) / this.#opts.speed) : 0;
    this.#timer = setTimeout(() => {
      for (const r of batch.readings) this.#latest[r.key] = r;
      for (const cb of this.#subs) cb(batch.readings);
      this.#schedule(i + 1);
    }, i === 0 ? 0 : delay);
  }
}

function build(t: ParsedTranscript): { batches: Batch[]; caps: Capabilities; dtc: DtcReport; vin: VinResult } {
  const recordedAt = t.header ? Date.parse(t.header.recorded_at) : Number.NaN;
  const baseTs = Number.isFinite(recordedAt) ? recordedAt : 0;
  const polledKeys = new Set<TelemetryKey>(
    (t.header?.keys ?? ALL_KEYS).filter((k) => PID_BY_KEY.has(k)),
  );

  const supportedPids = new Set<number>();
  let discoveryOk = false;
  let atrv: "supported" | "unsupported" | "unknown" = "unknown";
  let dtc: DtcReport = { stored: null, pending: null, reason: "no_data", detail: "not in transcript" };
  let vin: VinResult = { vin: null, reason: "no_data", detail: "not in transcript" };
  let dtcSupport: "supported" | "unsupported" | "unknown" = "unknown";
  let vinSupport: "supported" | "unsupported" | "unknown" = "unknown";
  const cycles = new Map<number, Batch>();

  for (const { entry, decoded } of redecode(t)) {
    const isSupportQuery = /^01[02468ACE]0$/.test(entry.cmd);
    if (isSupportQuery && (entry.phase === "init" || entry.phase === "discover")) {
      if (Array.isArray(decoded.value)) {
        discoveryOk = true;
        for (const p of decoded.value as number[]) supportedPids.add(p);
      }
      continue;
    }
    if (entry.cmd === "ATRV" && entry.phase === "init") {
      atrv = typeof decoded.value === "number" ? "supported" : decoded.reason === "unsupported" ? "unsupported" : atrv;
    }
    if (entry.cmd === "03") {
      dtc = Array.isArray(decoded.value)
        ? { stored: decoded.value as string[], pending: null }
        : { stored: null, pending: null, reason: decoded.reason ?? "error", ...(decoded.detail ? { detail: decoded.detail } : {}) };
      if (Array.isArray(decoded.value)) dtcSupport = "supported";
    }
    if (entry.cmd === "07" && dtc.stored) {
      dtc = { stored: dtc.stored, pending: Array.isArray(decoded.value) ? (decoded.value as string[]) : null };
    }
    if (entry.cmd === "0902") {
      if (entry.redacted && typeof entry.value === "string") {
        vin = { vin: entry.value, valid: false };
        vinSupport = "supported";
      } else if (typeof decoded.value === "string") {
        vin = { vin: decoded.value, valid: decoded.unit !== "unvalidated" };
        vinSupport = "supported";
      } else {
        vin = { vin: null, reason: decoded.reason ?? "error" };
        if (decoded.reason === "no_data") vinSupport = "unsupported";
      }
    }
    if (entry.phase === "poll" && entry.cycle !== null && entry.cycle !== undefined && decoded.key) {
      let b = cycles.get(entry.cycle);
      if (!b) cycles.set(entry.cycle, (b = { t_ms: entry.t_ms, readings: [] }));
      const unit = PID_BY_KEY.get(decoded.key)!.unit;
      const ts = baseTs + entry.t_ms;
      b.readings.push(
        typeof decoded.value === "number"
          ? { key: decoded.key, unit, source: "replay", ts, cmd: entry.cmd, raw: entry.raw, value: decoded.value, quality: "measured" }
          : {
              key: decoded.key,
              unit,
              source: "replay",
              ts,
              cmd: entry.cmd,
              raw: entry.raw,
              value: null,
              reason: decoded.reason ?? "error",
              ...(decoded.detail ? { detail: decoded.detail } : {}),
            },
      );
    }
  }

  const keys = emptyKeySupport("unknown");
  for (const key of ALL_KEYS) {
    const def = PID_BY_KEY.get(key)!;
    if (def.pid === null) keys[key] = atrv;
    else if (discoveryOk) keys[key] = supportedPids.has(def.pid) ? "supported" : "unsupported";
  }

  // Mirror the live provider: unsupported polled keys appear as explicit nulls in every batch.
  const batches = [...cycles.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
  for (const b of batches) {
    for (const key of polledKeys) {
      if (keys[key] === "unsupported" && !b.readings.some((r) => r.key === key)) {
        b.readings.push({
          key,
          unit: PID_BY_KEY.get(key)!.unit,
          source: "replay",
          ts: baseTs + b.t_ms,
          cmd: PID_BY_KEY.get(key)!.cmd,
          value: null,
          reason: "unsupported",
        });
      }
    }
  }

  const adapterMeta = t.meta.find((m) => m.type === "adapter");
  const caps: Capabilities = {
    kind: "replay",
    live: false,
    synthetic: t.header?.synthetic ?? true,
    keys,
    dtc: dtcSupport,
    vin: vinSupport,
    adapter: adapterMeta ? ((({ type: _t, ...rest }) => rest)(adapterMeta) as unknown as Capabilities["adapter"]) : null,
  };
  return { batches, caps, dtc, vin };
}
