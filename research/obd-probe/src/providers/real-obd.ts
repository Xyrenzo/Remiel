/**
 * Live ELM327 provider. Depends only on the abstract ObdTransport, so the same
 * class runs on the laptop (serialport) and in the Android app (SPP/BLE plugin).
 */

import { Elm327Session, type Exchange } from "../elm327/session.ts";
import { AdapterNotRespondingError, discoverPids, initializeElm327, type AdapterInfo } from "../elm327/init.ts";
import { decodeExchange, type Decoded } from "../elm327/decode.ts";
import { ALL_KEYS, PID_BY_KEY, type TelemetryKey } from "../elm327/pids.ts";
import type { FrameContext } from "../elm327/response.ts";
import { frameContextFor } from "../elm327/protocol.ts";
import { systemClock, type Clock, type ObdTransport } from "../elm327/transport.ts";
import {
  emptyKeySupport,
  type Capabilities,
  type DtcReport,
  type ProviderStatus,
  type Reading,
  type StartResult,
  type TelemetryProvider,
  type TranscriptEntry,
  type VinResult,
} from "./types.ts";

export interface RealObdOptions {
  /** Keys to poll. Default: all. */
  keys?: TelemetryKey[];
  intervalMs?: number;
  /** ATH1 instead of ATH0 (shows which ECU answered). */
  headers?: boolean;
  pidTimeoutMs?: number;
  dtcTimeoutMs?: number;
  searchTimeoutMs?: number;
  /** Fully failed poll cycles before one re-init attempt. */
  maxFailedCycles?: number;
  onTranscript?: (e: TranscriptEntry) => void;
  clock?: Clock;
  wallClock?: () => number;
  /** Mark capabilities as synthetic (simulator). */
  synthetic?: boolean;
  /** Drain time after a timeout (ms). */
  drainMs?: number;
}

type Phase = TranscriptEntry["phase"];

export class RealObdProvider implements TelemetryProvider {
  readonly kind = "real_obd" as const;
  readonly #session: Elm327Session;
  readonly #opts: Required<Omit<RealObdOptions, "onTranscript" | "keys">> &
    Pick<RealObdOptions, "onTranscript"> & { keys: TelemetryKey[] };
  #frame: FrameContext;
  #adapter: AdapterInfo | null = null;
  #supported: Set<number> | null = null;
  #caps: Capabilities;
  #latest: Partial<Record<TelemetryKey, Reading>> = {};
  readonly #subs = new Set<(b: Reading[]) => void>();
  readonly #statusSubs = new Set<(s: ProviderStatus) => void>();
  #phase: Phase = "other";
  #cycle: number | null = null;
  #cycleCount = 0;
  readonly #t0: number;
  #polling = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #op: Promise<unknown> = Promise.resolve();
  #failedCycles = 0;
  #reinitTried = false;

  constructor(transport: ObdTransport, opts: RealObdOptions = {}) {
    this.#opts = {
      keys: opts.keys ?? [...ALL_KEYS],
      intervalMs: opts.intervalMs ?? 1000,
      headers: opts.headers ?? false,
      pidTimeoutMs: opts.pidTimeoutMs ?? 1500,
      dtcTimeoutMs: opts.dtcTimeoutMs ?? 3000,
      searchTimeoutMs: opts.searchTimeoutMs ?? 15000,
      maxFailedCycles: opts.maxFailedCycles ?? 3,
      onTranscript: opts.onTranscript,
      clock: opts.clock ?? systemClock,
      wallClock: opts.wallClock ?? Date.now,
      synthetic: opts.synthetic ?? false,
      drainMs: opts.drainMs ?? 300,
    };
    this.#t0 = this.#opts.clock.now();
    this.#frame = frameContextFor(this.#opts.headers, null);
    this.#session = new Elm327Session(transport, {
      clock: this.#opts.clock,
      drainMs: this.#opts.drainMs,
      onExchange: (ex) => this.#record(ex),
    });
    this.#caps = this.#buildCaps();
  }

  // ---- lifecycle ---------------------------------------------------------

  /** Init + PID discovery, no polling. */
  connect(): Promise<StartResult> {
    return this.#exclusive("init", async () => {
      try {
        const init = await initializeElm327(this.#session, {
          headers: this.#opts.headers,
          searchTimeoutMs: this.#opts.searchTimeoutMs,
        });
        this.#adapter = init.adapter;
        this.#frame = init.frame;
        if (init.adapter.vehicleConnected) {
          this.#phase = "discover";
          const disc = await discoverPids(this.#session, this.#frame, init.first0100);
          this.#supported = disc.supported;
        }
        this.#caps = this.#buildCaps();
        this.#emitStatus({ type: "connected", adapter: this.#adapter });
        if (!init.adapter.vehicleConnected) {
          return { ok: false as const, error: `vehicle not responding: ${init.adapter.vehicleError}`, capabilities: this.#caps };
        }
        return { ok: true as const, capabilities: this.#caps };
      } catch (e) {
        const msg = e instanceof AdapterNotRespondingError ? e.message : `init failed: ${(e as Error).message}`;
        this.#emitStatus({ type: "disconnected", error: msg });
        return { ok: false as const, error: msg, capabilities: this.#caps };
      }
    });
  }

  startPolling(): void {
    if (this.#polling) return;
    this.#polling = true;
    const tick = async () => {
      if (!this.#polling) return;
      const started = this.#opts.clock.now();
      await this.pollOnce().catch(() => undefined);
      if (!this.#polling) return;
      const wait = Math.max(0, this.#opts.intervalMs - (this.#opts.clock.now() - started));
      this.#timer = setTimeout(tick, wait);
    };
    void tick();
  }

  async start(): Promise<StartResult> {
    const r = await this.connect();
    if (r.ok) this.startPolling();
    return r;
  }

  async stop(): Promise<void> {
    this.#polling = false;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    await this.#op.catch(() => undefined);
    await this.#session.close();
  }

  // ---- data ----------------------------------------------------------------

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

  /** One poll cycle over the configured keys. Unsupported keys are null without a bus request. */
  pollOnce(): Promise<Reading[]> {
    return this.#exclusive("poll", async () => {
      this.#cycle = this.#cycleCount++;
      const batch: Reading[] = [];
      let sent = 0;
      let failed = 0;
      for (const key of this.#opts.keys) {
        const def = PID_BY_KEY.get(key)!;
        if (this.#caps.keys[key] !== "supported") {
          batch.push(this.#nullReading(key, def.cmd, "unsupported"));
          continue;
        }
        sent++;
        const ex = await this.#session.execute(def.cmd, { timeoutMs: this.#opts.pidTimeoutMs });
        const d = decodeExchange(ex.cmd, ex.raw, this.#frame, { timedOut: ex.timedOut });
        if (d.reason === "timeout" || d.reason === "error") failed++;
        batch.push(this.#toReading(key, ex, d));
      }
      this.#cycle = null;
      for (const r of batch) this.#latest[r.key] = r;
      for (const cb of this.#subs) cb(batch);
      await this.#checkHealth(sent, failed);
      return batch;
    });
  }

  readDtcs(): Promise<DtcReport> {
    return this.#exclusive("dtc", async () => {
      if (!this.#adapter?.vehicleConnected) {
        return { stored: null, pending: null, reason: "error" as const, detail: "vehicle not connected" };
      }
      const stored = await this.#session.execute("03", { timeoutMs: this.#opts.dtcTimeoutMs });
      const ds = decodeExchange("03", stored.raw, this.#frame, { timedOut: stored.timedOut });
      if (!Array.isArray(ds.value)) {
        this.#caps = { ...this.#caps, dtc: ds.reason === "no_data" ? "unknown" : this.#caps.dtc };
        return { stored: null, pending: null, reason: ds.reason ?? "error", ...(ds.detail ? { detail: ds.detail } : {}) };
      }
      const pending = await this.#session.execute("07", { timeoutMs: this.#opts.dtcTimeoutMs });
      const dp = decodeExchange("07", pending.raw, this.#frame, { timedOut: pending.timedOut });
      this.#caps = { ...this.#caps, dtc: "supported" };
      return { stored: ds.value as string[], pending: Array.isArray(dp.value) ? (dp.value as string[]) : null };
    });
  }

  readVin(): Promise<VinResult> {
    return this.#exclusive("vin", async () => {
      if (!this.#adapter?.vehicleConnected) return { vin: null, reason: "error" as const, detail: "vehicle not connected" };
      const ex = await this.#session.execute("0902", { timeoutMs: this.#opts.dtcTimeoutMs });
      const d = decodeExchange("0902", ex.raw, this.#frame, { timedOut: ex.timedOut });
      if (typeof d.value !== "string") {
        this.#caps = { ...this.#caps, vin: d.reason === "no_data" ? "unsupported" : this.#caps.vin };
        return { vin: null, reason: d.reason ?? "error", ...(d.detail ? { detail: d.detail } : {}) };
      }
      this.#caps = { ...this.#caps, vin: "supported" };
      return { vin: d.value, valid: d.unit !== "unvalidated" };
    });
  }

  // ---- internals -----------------------------------------------------------

  #exclusive<T>(phase: Phase, fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      this.#phase = phase;
      try {
        return await fn();
      } finally {
        this.#phase = "other";
      }
    };
    const p = this.#op.then(run, run);
    this.#op = p.catch(() => undefined);
    return p;
  }

  async #checkHealth(sent: number, failed: number): Promise<void> {
    if (sent === 0) return;
    if (failed < sent) {
      this.#failedCycles = 0;
      return;
    }
    this.#failedCycles++;
    this.#emitStatus({ type: "degraded", consecutiveFailures: this.#failedCycles });
    if (this.#failedCycles < this.#opts.maxFailedCycles) return;
    if (this.#reinitTried) {
      this.#polling = false;
      this.#emitStatus({ type: "disconnected", error: "adapter stopped answering" });
      return;
    }
    this.#reinitTried = true;
    try {
      const prevPhase = this.#phase;
      this.#phase = "init";
      const init = await initializeElm327(this.#session, { headers: this.#opts.headers, searchTimeoutMs: this.#opts.searchTimeoutMs });
      this.#phase = prevPhase;
      this.#adapter = init.adapter;
      this.#frame = init.frame;
      this.#failedCycles = 0;
      this.#emitStatus({ type: "reinitialized" });
    } catch (e) {
      this.#polling = false;
      this.#emitStatus({ type: "disconnected", error: (e as Error).message });
    }
  }

  #record(ex: Exchange): void {
    if (!this.#opts.onTranscript) return;
    const d = decodeExchange(ex.cmd, ex.raw, this.#frame, { timedOut: ex.timedOut });
    const entry: TranscriptEntry = {
      t_ms: Math.round(ex.startedAt - this.#t0),
      phase: this.#phase,
      cycle: this.#phase === "poll" ? this.#cycle : null,
      cmd: ex.cmd,
      raw: ex.raw,
      status: d.status,
      pid: d.pid,
      key: d.key,
      value: d.value,
      unit: d.unit,
      ...(d.reason ? { reason: d.reason } : {}),
      ...(d.detail ? { detail: d.detail } : {}),
      ms: ex.durationMs,
    };
    this.#opts.onTranscript(entry);
  }

  #toReading(key: TelemetryKey, ex: Exchange, d: Decoded): Reading {
    const unit = PID_BY_KEY.get(key)!.unit;
    const ts = this.#opts.wallClock();
    if (typeof d.value === "number") {
      return { key, unit, source: "real_obd", ts, cmd: ex.cmd, raw: ex.raw, value: d.value, quality: "measured" };
    }
    return {
      key,
      unit,
      source: "real_obd",
      ts,
      cmd: ex.cmd,
      raw: ex.raw,
      value: null,
      reason: d.reason ?? "error",
      ...(d.detail ? { detail: d.detail } : {}),
    };
  }

  #nullReading(key: TelemetryKey, cmd: string, reason: "unsupported"): Reading {
    return { key, unit: PID_BY_KEY.get(key)!.unit, source: "real_obd", ts: this.#opts.wallClock(), cmd, value: null, reason };
  }

  #buildCaps(): Capabilities {
    const keys = emptyKeySupport("unknown");
    for (const key of ALL_KEYS) {
      const def = PID_BY_KEY.get(key)!;
      if (def.pid === null) {
        if (this.#adapter) {
          keys[key] = this.#adapter.voltage !== null ? "supported" : this.#adapter.unsupportedAt.includes("ATRV") ? "unsupported" : "unknown";
        }
      } else if (this.#supported) {
        keys[key] = this.#supported.has(def.pid) ? "supported" : "unsupported";
      }
    }
    return {
      kind: "real_obd",
      live: true,
      synthetic: this.#opts.synthetic,
      keys,
      dtc: this.#caps?.dtc ?? "unknown",
      vin: this.#caps?.vin ?? "unknown",
      adapter: this.#adapter,
    };
  }

  #emitStatus(s: ProviderStatus): void {
    for (const cb of this.#statusSubs) cb(s);
  }

  /** Frame context in use (for tests/diagnostics). */
  get frameContext(): FrameContext {
    return this.#frame;
  }

  /** Mode 01 PIDs reported by the vehicle (null before discovery). */
  get supportedPids(): ReadonlySet<number> | null {
    return this.#supported;
  }
}
