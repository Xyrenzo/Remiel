// Records the phone's signal while the traveller has switched it on, and applies the log to the app's
// road graph so measured stretches replace the modelled coverage.
import { useCallback, useEffect, useRef, useState } from "react";
import type { SignalSample } from "@remiel/coverage";
import { combineSamples, dueForSample, loadSamples, sampleFrom, saveSamples } from "./domain/signal-log.ts";
import type { ObservedSummary } from "./domain/observed.ts";
import type { MobileServices } from "./services.ts";

const storage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
};
const RELOAD_MS = 60_000;

export interface SignalLogState {
  /** Only the Android app can read the modem. */
  supported: boolean;
  count: number;
  summary: ObservedSummary | null;
  error: "permission" | null;
  clear(): void;
}

export function useSignalLog(
  services: MobileServices, enabled: boolean, regionKey: string | null, refused: () => void,
): SignalLogState {
  const port = services.signal;
  const [samples, setSamples] = useState<SignalSample[]>([]);
  const [summary, setSummary] = useState<ObservedSummary | null>(null);
  const [error, setError] = useState<"permission" | null>(null);
  const web = useRef<SignalSample[] | null>(null);
  const applied = useRef(false);
  const onRefused = useRef(refused);
  onRefused.current = refused;

  const reload = useCallback(async () => {
    const lines = port ? await port.readSignalLog().then(result => result.lines, () => "") : "";
    const combined = combineSamples(web.current ??= loadSamples(storage), lines);
    setSamples(previous => previous.length === combined.length && previous.at(-1)?.at === combined.at(-1)?.at
      ? previous : combined);
  }, [port]);

  useEffect(() => {
    void reload();
    const onVisible = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onVisible);
    const timer = enabled ? window.setInterval(() => void reload(), RELOAD_MS) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [reload, enabled]);

  useEffect(() => {
    if (!port) return;
    if (!enabled) {
      void port.setSignalLog({ enabled: false }).catch(() => {});
      return;
    }
    let active = true;
    let watch: number | undefined;
    let last: { at: number; networkType: string } | null = null;
    let reading = false;
    void port.permit().catch(() => false).then(granted => {
      if (!active) return;
      if (!granted || !navigator.geolocation) {
        setError("permission");
        onRefused.current();
        return;
      }
      setError(null);
      void port.setSignalLog({ enabled: true }).catch(() => {});
      watch = navigator.geolocation.watchPosition(position => {
        if (reading) return;
        reading = true;
        void port.coverageReading().then(({ reading: value }) => {
          if (!active || !value || !dueForSample(last, position.timestamp, value.networkType)) return;
          const sample = sampleFrom(value, {
            at: position.timestamp, lat: position.coords.latitude, lon: position.coords.longitude,
            accuracyM: position.coords.accuracy,
          });
          if (!sample) return;
          last = { at: sample.at, networkType: sample.networkType };
          web.current = [...web.current ?? loadSamples(storage), sample];
          saveSamples(storage, web.current);
        }).catch(() => {}).finally(() => { reading = false; });
      }, () => {}, { enableHighAccuracy: true, maximumAge: 5_000 });
    });
    return () => {
      active = false;
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
    };
  }, [port, enabled]);

  useEffect(() => {
    // Nothing to apply, and nothing applied before that an emptied log would have to remove.
    if (!regionKey || (!samples.length && !applied.current)) {
      if (!samples.length) setSummary(null);
      return;
    }
    let active = true;
    void services.observe(samples).then(next => {
      applied.current = next.key !== "";
      if (active) setSummary(next);
    }, () => {});
    return () => { active = false; };
  }, [services, samples, regionKey]);

  const clear = useCallback(() => {
    web.current = [];
    saveSamples(storage, []);
    void (port?.clearSignalLog() ?? Promise.resolve()).catch(() => {}).finally(() => setSamples([]));
  }, [port]);

  return { supported: Boolean(port), count: samples.length, summary, error, clear };
}
