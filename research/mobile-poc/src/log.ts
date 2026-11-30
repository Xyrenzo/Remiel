// Structured evidence log: every check yields a CheckResult, persisted to
//   <app external files>/remiel-poc/results.json   (adb pull-able, no root / run-as needed)
//   <app data>/remiel-poc/results.json              (fallback, run-as)
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

export type Status = "ok" | "partial" | "error" | "skipped";
export interface CheckResult {
  id: string;
  name: string;
  status: Status;
  reason?: string;
  data?: unknown;
  started_at: string;
  duration_ms: number;
  session_id: string;
}

export const SESSION_ID = new Date().toISOString().replace(/[:.]/g, "-") + "-" + Math.random().toString(36).slice(2, 6);
export const RESULTS_DIR = "remiel-poc";
export const RESULTS_FILE = `${RESULTS_DIR}/results.json`;
const results: CheckResult[] = [];
let persistChain: Promise<void> = Promise.resolve();
let listeners: Array<(r: CheckResult) => void> = [];

const logEl = () => document.getElementById("log")!;
export function line(msg: string): void {
  const ts = new Date().toISOString().slice(11, 23);
  const el = logEl();
  el.textContent = `[${ts}] ${msg}\n` + el.textContent;
  console.log("[poc] " + msg);
}

export function onResult(cb: (r: CheckResult) => void): void { listeners.push(cb); }
export function allResults(): CheckResult[] { return results; }

export class CheckError extends Error {
  status: Status; data?: unknown;
  constructor(status: Status, reason: string, data?: unknown) { super(reason); this.status = status; this.data = data; }
}

/** Runs one check, catches everything, records a structured result. */
export async function runCheck(id: string, name: string, fn: () => Promise<{ status?: Status; reason?: string; data?: unknown }>): Promise<CheckResult> {
  const t0 = performance.now();
  const started_at = new Date().toISOString();
  line(`▶ ${id} ${name}`);
  listeners.forEach((l) => l({ id, name, status: "skipped", reason: "running", started_at, duration_ms: 0, session_id: SESSION_ID }));
  let r: CheckResult;
  try {
    const out = await fn();
    r = { id, name, status: out.status ?? "ok", reason: out.reason, data: out.data, started_at, duration_ms: Math.round(performance.now() - t0), session_id: SESSION_ID };
  } catch (e) {
    const err = e as Error & { code?: string; status?: Status; data?: unknown };
    r = { id, name, status: err instanceof CheckError ? err.status : "error", reason: `${err?.name ?? "Error"}: ${err?.message ?? String(e)}${err?.code ? ` (code=${err.code})` : ""}`, data: err?.data, started_at, duration_ms: Math.round(performance.now() - t0), session_id: SESSION_ID };
  }
  results.push(r);
  line(`${r.status === "ok" ? "✔" : r.status === "partial" ? "◐" : "✖"} ${id} ${r.status} ${r.reason ?? ""} (${r.duration_ms} ms)\n${JSON.stringify(r.data ?? {}, null, 1).slice(0, 1800)}`);
  listeners.forEach((l) => l(r));
  void persist();
  return r;
}

async function readExisting(directory: Directory): Promise<CheckResult[]> {
  try {
    const f = await Filesystem.readFile({ path: RESULTS_FILE, directory, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(typeof f.data === "string" ? f.data : await (f.data as Blob).text());
    return Array.isArray(parsed.results) ? parsed.results : [];
  } catch { return []; }
}

/** Results from all sessions are kept (merge by session_id+id+started_at) so restart evidence accumulates. */
export function persist(): Promise<void> {
  persistChain = persistChain.then(async () => {
    if (!Capacitor.isNativePlatform()) { try { localStorage.setItem("poc.results", JSON.stringify(results)); } catch { /* ignore */ } return; }
    for (const directory of [Directory.External, Directory.Data]) {
      try {
        const prev = (await readExisting(directory)).filter((p) => p.session_id !== SESSION_ID);
        const doc = { app: "kz.remiel.mobilepoc", written_at: new Date().toISOString(), device: deviceInfo(), results: [...prev, ...results] };
        await Filesystem.writeFile({ path: RESULTS_FILE, directory, data: JSON.stringify(doc, null, 1), encoding: Encoding.UTF8, recursive: true });
      } catch (e) { console.warn("persist failed", directory, e); }
    }
  });
  return persistChain;
}

export function deviceInfo() {
  return {
    platform: Capacitor.getPlatform(),
    native: Capacitor.isNativePlatform(),
    ua: navigator.userAgent,
    hw_concurrency: navigator.hardwareConcurrency,
    device_memory_gb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
    cross_origin_isolated: (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated ?? null,
    location: location.href,
  };
}

export function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`timeout after ${ms} ms: ${what}`)), ms))]);
}
