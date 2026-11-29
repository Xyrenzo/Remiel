/**
 * Transcript / replay JSONL. One file is both the hardware log we ask the user
 * to send and the input for ReplayObdProvider.
 *
 *   {"type":"header","format":"remiel-obd-transcript","version":1,"synthetic":false,...}
 *   {"type":"adapter", ...AdapterInfo}                         (optional, informational)
 *   {"t_ms":0,"phase":"init","cmd":"ATZ","raw":"ATZ\r\r\rELM327 v1.5\r\r>","status":"ok",...}
 *   {"t_ms":5120,"phase":"poll","cycle":0,"cmd":"010D","raw":"41 0D 00 \r\r>","pid":"010D",
 *    "key":"speed_kmh","value":0,"unit":"km/h","status":"ok","ms":48}
 *   {"type":"summary", ...}                                    (optional, informational)
 *
 * Lines without "type" are exchanges. Typed lines other than "header" are
 * ignored by replay logic.
 */

import { decodeExchange } from "../elm327/decode.ts";
import { decodeDpn, frameContextFor, type ProtocolInfo } from "../elm327/protocol.ts";
import type { TranscriptEntry, TranscriptHeader } from "./types.ts";

export interface ParsedTranscript {
  header: TranscriptHeader | null;
  entries: TranscriptEntry[];
  /** Other typed lines (adapter, summary, ...). */
  meta: Array<Record<string, unknown>>;
  /** Unparseable lines, 1-based line numbers. */
  errors: Array<{ line: number; error: string }>;
}

const MAX_LINE = 1_000_000;

export function parseTranscript(text: string): ParsedTranscript {
  const out: ParsedTranscript = { header: null, entries: [], meta: [], errors: [] };
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    if (line.length > MAX_LINE) {
      out.errors.push({ line: i + 1, error: "line too long" });
      return;
    }
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch (e) {
      out.errors.push({ line: i + 1, error: (e as Error).message });
      return;
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      out.errors.push({ line: i + 1, error: "not an object" });
      return;
    }
    const o = obj as Record<string, unknown>;
    if (o.type === "header") {
      if (o.format !== "remiel-obd-transcript") out.errors.push({ line: i + 1, error: `unknown format ${String(o.format)}` });
      if (o.version !== 1 || typeof o.synthetic !== "boolean" || typeof o.headers !== "boolean" ||
          typeof o.recorded_at !== "string" || !Number.isFinite(Date.parse(o.recorded_at)) ||
          (o.keys !== undefined && !Array.isArray(o.keys))) {
        out.errors.push({ line: i + 1, error: "invalid version 1 transcript header" });
        return;
      }
      out.header = o as unknown as TranscriptHeader;
    } else if (typeof o.type === "string") {
      out.meta.push(o);
    } else if (typeof o.cmd === "string" && typeof o.raw === "string" && typeof o.t_ms === "number" && Number.isFinite(o.t_ms) && o.t_ms >= 0) {
      out.entries.push(o as unknown as TranscriptEntry);
    } else {
      out.errors.push({ line: i + 1, error: "exchange line needs t_ms, cmd, raw" });
    }
  });
  return out;
}

export function toJsonlLine(obj: object): string {
  return JSON.stringify(obj) + "\n";
}

/**
 * Re-decode every exchange in recording order, tracking the protocol the same
 * way the live provider does (it becomes known after the ATDPN reply).
 */
export function* redecode(t: ParsedTranscript): Generator<{ entry: TranscriptEntry; decoded: ReturnType<typeof decodeExchange> }> {
  const headers = t.header?.headers ?? false;
  let protocol: ProtocolInfo | null = null;
  for (const entry of t.entries) {
    const frame = frameContextFor(headers, protocol);
    const decoded = decodeExchange(entry.cmd, entry.raw, frame, { timedOut: entry.status === "timeout" });
    yield { entry, decoded };
    if (entry.cmd === "ATDPN" && decoded.status === "ok" && typeof decoded.value === "string") {
      protocol = decodeDpn(decoded.value) ?? protocol;
    }
  }
}

export interface VerifyResult {
  ok: boolean;
  checked: number;
  skipped: number;
  mismatches: Array<{ t_ms: number; cmd: string; recorded: unknown; decoded: unknown; field: "value" | "status" }>;
}

/** The recorded value must equal what the decoder computes from `raw` now. */
export function verifyTranscript(t: ParsedTranscript): VerifyResult {
  const res: VerifyResult = { ok: true, checked: 0, skipped: 0, mismatches: [] };
  for (const { entry, decoded } of redecode(t)) {
    if (entry.redacted) {
      res.skipped++;
      continue;
    }
    res.checked++;
    if (JSON.stringify(decoded.value) !== JSON.stringify(entry.value ?? null)) {
      res.mismatches.push({ t_ms: entry.t_ms, cmd: entry.cmd, recorded: entry.value, decoded: decoded.value, field: "value" });
    } else if (decoded.status !== entry.status) {
      res.mismatches.push({ t_ms: entry.t_ms, cmd: entry.cmd, recorded: entry.status, decoded: decoded.status, field: "status" });
    }
  }
  res.ok = t.errors.length === 0 && res.mismatches.length === 0;
  return res;
}
