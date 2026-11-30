// The phone's own signal log (@remiel/coverage samples). The web layer records while the app is open;
// on Android the trip service also records in the background. Everything stays on the device.
import { mergeSamples, parseSample } from "@remiel/coverage";
import type { SignalSample } from "@remiel/coverage";
import type { KeyValue } from "../llm/ports.ts";

const KEY = "remiel.coverage.samples";
/** About 80 hours of recording; older samples are dropped first. */
export const MAX_WEB_SAMPLES = 20_000;
export const SAMPLE_INTERVAL_MS = 15_000;

export interface CoverageReading {
  networkType: string;
  signalLevel: number | null;
  operator: string | null;
}

export interface Fix {
  at: number;
  lat: number;
  lon: number;
  accuracyM: number;
}

export function sampleFrom(reading: CoverageReading, fix: Fix): SignalSample | null {
  return parseSample({
    at: Math.round(fix.at), lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM,
    signalLevel: reading.signalLevel, networkType: reading.networkType, operator: reading.operator,
  });
}

/** One sample per interval, or at once when the network state changes. */
export function dueForSample(previous: { at: number; networkType: string } | null, at: number, networkType: string): boolean {
  return !previous || networkType !== previous.networkType || at - previous.at >= SAMPLE_INTERVAL_MS;
}

function parseList(values: readonly unknown[]): SignalSample[] {
  return values.flatMap(value => {
    const sample = parseSample(value);
    return sample ? [sample] : [];
  });
}

export function loadSamples(storage: KeyValue): SignalSample[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? parseList(value) : [];
  } catch {
    return [];
  }
}

export function saveSamples(storage: KeyValue, samples: readonly SignalSample[]) {
  try {
    storage.setItem(KEY, JSON.stringify(samples.slice(-MAX_WEB_SAMPLES)));
  } catch {
    // Storage full or blocked: the samples of this launch stay in memory.
  }
}

/** The native log is JSON lines; broken lines (a write cut short) are skipped. */
export function parseNativeLog(lines: string): SignalSample[] {
  return parseList(lines.split("\n").flatMap(line => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as unknown];
    } catch {
      return [];
    }
  }));
}

export function combineSamples(web: readonly SignalSample[], nativeLines: string): SignalSample[] {
  return mergeSamples(web, parseNativeLog(nativeLines));
}

/** The SIM that recorded last: coverage differs between operators, so the layer uses only that one. */
export function latestOperator(samples: readonly SignalSample[]): string | null {
  for (let index = samples.length - 1; index >= 0; index--) {
    const operator = samples[index]!.operator;
    if (operator) return operator;
  }
  return null;
}
