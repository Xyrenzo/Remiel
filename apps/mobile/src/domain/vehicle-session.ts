// One vehicle data source at a time (packages/vehicle/README.md): a read-only ELM327 adapter, a
// recorded transcript or manual input. Its advice is a planner hint only: nothing here reaches
// TripInput, competition factors or the assess/ask records.
import {
  evaluateVehicleAdvice, ManualProvider, openMobileObdTransport, RealObdProvider, ReplayObdProvider,
} from "@remiel/vehicle";
import type {
  AdapterInfo, ProviderStatus, Reading, TelemetryKey, TelemetryProvider, VehicleAdvice, VehicleRangeProfile,
} from "@remiel/vehicle";
import type { MobileObdConnection, MobileObdPlugin } from "@remiel/contracts/mobile-bridge";

export type VehicleMode = "adapter" | "replay" | "manual";
export type VehicleLink = "idle" | "connecting" | "connected" | "degraded" | "disconnected";

const WINDOW_MS = 60_000;
const POLL_MS = 2_000;
/** The native bridge closes the link on a read timeout, so a slow reply must not count as one. */
const PID_TIMEOUT_MS = 5_000;

/** Readings of one source session, kept for the planner card after the adapter is released. */
export interface VehicleSample {
  mode: VehicleMode;
  synthetic: boolean;
  history: Reading[][];
  /** Wall clock of the newest reading (replay: when it was recorded). */
  atMs: number;
}

export interface VehicleFrame {
  mode: VehicleMode;
  link: VehicleLink;
  error: string | null;
  synthetic: boolean;
  adapter: AdapterInfo | null;
  replay: { position: number; total: number; mismatches: number } | null;
  sample: VehicleSample | null;
}

export interface VehicleSession {
  frame(): VehicleFrame;
  subscribe(listener: (frame: VehicleFrame) => void): () => void;
  /** Switching releases the previous source and forgets its readings. */
  select(mode: VehicleMode): Promise<void>;
  connect(plugin: MobileObdPlugin, connection: MobileObdConnection): Promise<void>;
  loadReplay(jsonl: string): Promise<void>;
  nextReplay(): void;
  /** null clears the value. Out-of-range values are rejected, never clamped. */
  setManualFuel(percent: number | null): Promise<boolean>;
  /** Releases a live adapter and keeps the last sample. */
  disconnect(): Promise<void>;
}

export interface VehicleSessionOptions {
  now?: () => number;
  pollMs?: number;
  pidTimeoutMs?: number;
}

const message = (error: unknown) => {
  if (error instanceof Error) return error.message;
  const text = (error as { message?: unknown } | null)?.message;
  return typeof text === "string" ? text : String(error);
};

const emptyFrame = (mode: VehicleMode): VehicleFrame => ({
  mode, link: "idle", error: null, synthetic: false, adapter: null, replay: null, sample: null,
});

const newest = (batch: readonly Reading[]) => batch.reduce((latest, reading) => Math.max(latest, reading.ts), 0);

function appended(history: readonly Reading[][], batch: Reading[], nowMs: number): Reading[][] {
  return [...history, batch].filter(group => group.some(reading => reading.ts >= nowMs - WINDOW_MS));
}

export function createVehicleSession(options: VehicleSessionOptions = {}): VehicleSession {
  const now = options.now ?? Date.now;
  const listeners = new Set<(frame: VehicleFrame) => void>();
  let frame = emptyFrame("manual");
  /** Raised on every source change so that a late connect or callback cannot touch the new source. */
  let generation = 0;
  let release: (() => Promise<void>) | null = null;
  let replay: { batches: Reading[][]; index: number } | null = null;
  let manual: ManualProvider | null = null;

  function publish(next: Partial<VehicleFrame>) {
    frame = { ...frame, ...next };
    for (const listener of listeners) listener(frame);
  }

  /**
   * Drops the previous source at once, before anything is awaited: a source change made while a
   * connect is in flight must win. `released` settles when the old provider has stopped.
   */
  function reset(next?: VehicleFrame): { own: number; released: Promise<void> } {
    generation += 1;
    const previous = release;
    release = null;
    replay = null;
    manual = null;
    if (next) publish(next);
    return { own: generation, released: previous?.().catch(() => {}) ?? Promise.resolve() };
  }

  /** Connect attempts run one after another, so that closing a stale one cannot close a newer link. */
  let attempts: Promise<unknown> = Promise.resolve();

  async function open(plugin: MobileObdPlugin, connection: MobileObdConnection, own: number) {
    try {
      const transport = await openMobileObdTransport(plugin, connection);
      if (own !== generation) {
        await transport.close();
        return;
      }
      const provider = new RealObdProvider(transport, {
        intervalMs: options.pollMs ?? POLL_MS, pidTimeoutMs: options.pidTimeoutMs ?? PID_TIMEOUT_MS, wallClock: now,
      });
      let history: Reading[][] = [];
      attach(provider, own, batch => {
        const at = now();
        history = appended(history, batch, at);
        publish({ sample: { mode: "adapter", synthetic: false, history, atMs: at } });
      });
      const started = await provider.start();
      if (own !== generation) await provider.stop();
      else if (!started.ok) {
        const failed = reset();
        await failed.released;
        publish({ link: "disconnected", error: started.error });
      }
    } catch (error) {
      await plugin.close().catch(() => {});
      if (own === generation) publish({ link: "disconnected", error: message(error) });
    }
  }

  function attach(provider: TelemetryProvider, own: number, onBatch: (batch: Reading[]) => void) {
    const unsubscribe = provider.subscribe(batch => { if (own === generation) onBatch(batch); });
    const unsubscribeStatus = provider.onStatus?.((status: ProviderStatus) => {
      if (own !== generation) return;
      if (status.type === "connected") publish({ link: "connected", adapter: status.adapter, error: null });
      else if (status.type === "reinitialized") publish({ link: "connected", error: null });
      else if (status.type === "degraded") publish({ link: "degraded" });
      else if (status.type === "disconnected") {
        // After a native timeout or a lost link a new connection and provider are required.
        const previous = release;
        release = null;
        publish({ link: "disconnected", error: status.error });
        void previous?.().catch(() => {});
      }
    });
    release = async () => {
      unsubscribe();
      unsubscribeStatus?.();
      await provider.stop();
    };
  }

  const session: VehicleSession = {
    frame: () => frame,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    async select(mode) {
      if (mode === frame.mode) return;
      await reset(emptyFrame(mode)).released;
    },

    async connect(plugin, connection) {
      const { own, released } = reset({ ...emptyFrame("adapter"), link: "connecting" });
      const attempt = Promise.all([released, attempts])
        .then(() => own === generation ? open(plugin, connection, own) : undefined);
      attempts = attempt.catch(() => {});
      await attempt;
    },

    async loadReplay(jsonl) {
      const { own, released } = reset(emptyFrame("replay"));
      await released;
      if (own !== generation) return;
      let provider: ReplayObdProvider;
      try {
        provider = ReplayObdProvider.fromJsonl(jsonl);
      } catch (error) {
        publish({ error: message(error) });
        return;
      }
      const batches = provider.replayAll();
      if (provider.transcript.errors.length || !batches.length) {
        publish({ error: provider.transcript.errors[0]?.error ?? "transcript has no poll cycles" });
        return;
      }
      replay = { batches, index: -1 };
      publish({
        synthetic: provider.capabilities().synthetic, adapter: provider.capabilities().adapter,
        replay: { position: 0, total: batches.length, mismatches: provider.verify().mismatches.length },
      });
      session.nextReplay();
    },

    nextReplay() {
      if (!replay || !frame.replay) return;
      replay.index = (replay.index + 1) % replay.batches.length;
      const batch = replay.batches[replay.index]!;
      const at = newest(batch);
      const previous = replay.index === 0 ? [] : frame.sample?.history ?? [];
      publish({
        replay: { ...frame.replay, position: replay.index + 1 },
        sample: { mode: "replay", synthetic: frame.synthetic, history: appended(previous, batch, at), atMs: at },
      });
    },

    async setManualFuel(percent) {
      if (frame.mode !== "manual") await session.select("manual");
      if (!manual) {
        manual = new ManualProvider({ wallClock: now });
        const own = generation;
        attach(manual, own, batch => {
          const entered = batch.some(reading => reading.value !== null);
          publish({
            sample: entered ? { mode: "manual", synthetic: false, history: [batch], atMs: newest(batch) } : null,
          });
        });
        await manual.start();
      }
      try {
        if (percent === null) manual?.clear("fuel_level_pct");
        else manual?.set("fuel_level_pct", percent);
        publish({ error: null });
        return true;
      } catch (error) {
        manual?.clear("fuel_level_pct");
        publish({ error: message(error) });
        return false;
      }
    },

    async disconnect() {
      if (frame.mode !== "adapter" || frame.link === "idle") return;
      await reset({ ...frame, link: "idle", adapter: null }).released;
    },
  };
  return session;
}

/**
 * A recording is judged at its own time. A live or manual sample is judged now, so that old adapter
 * readings turn into "no data" instead of looking current.
 */
export function adviceFor(
  sample: VehicleSample, profile: VehicleRangeProfile, distanceKm: number | null, nowMs: number,
): VehicleAdvice {
  return evaluateVehicleAdvice(sample.history, {
    nowMs: sample.mode === "replay" ? sample.atMs : Math.max(nowMs, sample.atMs), profile, distanceKm,
  });
}

/** Newest reading per key in the latest batch of a sample. */
export function latestReadings(sample: VehicleSample | null): Partial<Record<TelemetryKey, Reading>> {
  const result: Partial<Record<TelemetryKey, Reading>> = {};
  for (const reading of sample?.history.at(-1) ?? []) result[reading.key] = reading;
  return result;
}
