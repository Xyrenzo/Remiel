/**
 * ELM327 response parsing. Pure functions, no I/O.
 *
 * Reference: ELM327 datasheet (ELM327DSJ), "Error Messages and Alerts" and
 * "Multiline Responses"; ISO 15765-2 (ISO-TP) framing for CAN.
 */

export type ResponseStatus =
  | "ok" // data, "OK", or identification text
  | "no_data" // NO DATA: no reply within AT ST (PID/mode unsupported, or filtered)
  | "unknown_command" // "?": adapter did not understand the command (clone gap)
  | "unable_to_connect" // UNABLE TO CONNECT: no protocol found (ignition off?)
  | "stopped" // STOPPED: a byte arrived while the adapter was busy
  | "timeout" // no ">" prompt within the application timeout
  | "error"; // CAN ERROR, BUS ERROR, BUS INIT: ...ERROR, BUFFER FULL, ERRxx, ...

export interface ParsedResponse {
  status: ResponseStatus;
  /** The error token when status is "error" (e.g. "CAN ERROR", "ERR94"). */
  error: string | null;
  /** Cleaned lines: no echo, no SEARCHING..., no BUS INIT, no prompt, trimmed. */
  lines: string[];
  searching: boolean;
  busInit: string | null;
}

/** Error and alert tokens from the datasheet. Matched on whole, whitespace-free lines. */
const ERROR_TOKENS: ReadonlyArray<[RegExp, string]> = [
  [/^CANERROR$/, "CAN ERROR"],
  [/^BUSERROR$/, "BUS ERROR"],
  [/^BUSBUSY$/, "BUS BUSY"],
  [/^BUFFERFULL$/, "BUFFER FULL"],
  [/^<?DATAERROR$/, "DATA ERROR"],
  [/^<RXERROR$/, "RX ERROR"],
  [/^FBERROR$/, "FB ERROR"],
  [/^LVRESET$/, "LV RESET"],
  [/^ACTALERT$/, "ACT ALERT"],
  [/^LPALERT$/, "LP ALERT"],
  [/^ERR[0-9A-F]{2}$/, "ERRxx"],
];

/**
 * Parse one complete response (everything received after sending `sentCmd`,
 * up to and optionally including the ">" prompt).
 */
export function parseResponse(raw: string, sentCmd: string): ParsedResponse {
  let text = raw.replace(/\0/g, "");
  const promptAt = text.lastIndexOf(">");
  if (promptAt >= 0) text = text.slice(0, promptAt);

  let searching = false;
  let busInit: string | null = null;
  const sentNorm = sentCmd.replace(/\s+/g, "").toUpperCase();

  const lines: string[] = [];
  for (const piece of text.split(/[\r\n]+/)) {
    let line = piece.trim();
    if (!line) continue;
    // Some clones glue SEARCHING... to the data on the same line.
    if (/SEARCHING\.\.\./i.test(line)) {
      searching = true;
      line = line.replace(/SEARCHING\.\.\./gi, "").trim();
      if (!line) continue;
    }
    const bi = /^BUS INIT:?\s*(.*)$/i.exec(line);
    if (bi) {
      busInit = line;
      // "BUS INIT: ...OK" may be followed by data on the same line on some clones.
      const rest = bi[1]!.replace(/^\.*\s*(OK|ERROR)?/i, "").trim();
      if (!/ERROR/i.test(line) && rest) lines.push(rest);
      continue;
    }
    lines.push(line);
  }

  // Echo removal: the first line equals the command we sent (ignoring spaces/case).
  if (lines.length > 0 && sentNorm && lines[0]!.replace(/\s+/g, "").toUpperCase() === sentNorm) {
    lines.shift();
  }

  const base = { lines, searching, busInit };

  if (busInit && /ERROR/i.test(busInit)) {
    return { ...base, status: "error", error: "BUS INIT ERROR" };
  }
  if (lines.length === 0) {
    // Nothing but a prompt. Treat as no data rather than inventing an "ok".
    return { ...base, status: "no_data", error: null };
  }

  const compact = lines.map((l) => l.replace(/\s+/g, "").toUpperCase());

  if (compact.some((l) => l === "STOPPED")) return { ...base, status: "stopped", error: "STOPPED" };
  if (compact.some((l) => l === "UNABLETOCONNECT")) {
    return { ...base, status: "unable_to_connect", error: "UNABLE TO CONNECT" };
  }
  for (const l of compact) {
    for (const [re, name] of ERROR_TOKENS) {
      if (re.test(l)) return { ...base, status: "error", error: name === "ERRxx" ? l : name };
    }
  }
  // "?" alone means the adapter rejected the command.
  if (compact.length === 1 && compact[0] === "?") return { ...base, status: "unknown_command", error: "?" };

  // NO DATA: only when no other line carries data (multi-ECU replies can mix).
  const nonNoData = compact.filter((l) => l !== "NODATA");
  if (nonNoData.length === 0) return { ...base, status: "no_data", error: null };

  return { ...base, lines: lines.filter((l) => l.replace(/\s+/g, "").toUpperCase() !== "NODATA"), status: "ok", error: null };
}

// ---------------------------------------------------------------------------
// OBD message assembly (headers on/off, CAN ISO-TP multi-frame, legacy)
// ---------------------------------------------------------------------------

export interface ObdMessage {
  /** Responding ECU: "7E8" (CAN 11-bit), "18DAF110" (CAN 29-bit), "10" (legacy source). null with headers off. */
  ecu: string | null;
  /** Payload starting with the response service byte (0x40 + mode). */
  bytes: number[];
}

export interface FrameContext {
  /** ATH1 was sent (headers shown). */
  headers: boolean;
  /** CAN header size when known from ATDPN; null = unknown (heuristic). */
  canIdBits: 11 | 29 | null;
  /** true for CAN protocols, false for J1850/ISO9141/KWP, null = unknown. */
  isCan: boolean | null;
}

export const DEFAULT_FRAME_CONTEXT: FrameContext = { headers: false, canIdBits: null, isCan: null };

/**
 * Turn cleaned response lines into OBD messages.
 *
 * Headers off (ATH0):
 *   "41 0D 3C"                    single line per ECU
 *   "014" / "0: 49 02 01 31 44 34" / "1: ..."   CAN multi-frame (byte count, then indexed frames)
 * Headers on (ATH1):
 *   "7E8 06 41 0D 3C"             CAN 11-bit: header + PCI + data
 *   "18 DA F1 10 03 41 0D 3C"     CAN 29-bit
 *   "7E8 10 14 49 02 01 ..." / "7E8 21 ..."   CAN first + consecutive frames
 *   "48 6B 10 41 0D 3C 5E"        J1850/ISO9141/KWP: 3 header bytes, data, checksum
 *
 * Lines that are not hex are skipped (they cannot be data). Throws nothing.
 */
export function assembleMessages(lines: string[], ctx: FrameContext = DEFAULT_FRAME_CONTEXT): ObdMessage[] {
  return ctx.headers ? assembleWithHeaders(lines, ctx) : assembleWithoutHeaders(lines);
}

function hexToBytes(hex: string): number[] | null {
  if (!/^[0-9A-F]*$/.test(hex) || hex.length % 2 !== 0) return null;
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function assembleWithoutHeaders(lines: string[]): ObdMessage[] {
  const out: ObdMessage[] = [];
  let pending: { total: number; bytes: number[] } | null = null;
  const flush = () => {
    if (pending) {
      out.push({ ecu: null, bytes: pending.bytes.slice(0, pending.total) });
      pending = null;
    }
  };
  for (const original of lines) {
    const l = original.replace(/\s+/g, "").toUpperCase();
    // ISO-TP byte count line, e.g. "014" (3 hex digits, odd, so never a data line).
    if (/^[0-9A-F]{3}$/.test(l)) {
      flush();
      pending = { total: parseInt(l, 16), bytes: [] };
      continue;
    }
    const framed = /^([0-9A-F]):([0-9A-F]*)$/.exec(l);
    if (framed) {
      const b = hexToBytes(framed[2]!);
      if (!b) continue;
      if (!pending) pending = { total: Number.POSITIVE_INFINITY, bytes: [] };
      pending.bytes.push(...b);
      continue;
    }
    const b = hexToBytes(l);
    if (!b || b.length === 0) continue;
    flush();
    out.push({ ecu: null, bytes: b });
  }
  flush();
  return out;
}

type HeaderKind = "can11" | "can29" | "legacy";

function classifyHeaderLine(l: string, ctx: FrameContext): HeaderKind {
  if (ctx.isCan === false) return "legacy";
  if (ctx.canIdBits === 11) return "can11";
  if (ctx.canIdBits === 29) return "can29";
  // Heuristic when the protocol is unknown: an 11-bit CAN id is 3 hex digits,
  // so the whitespace-free line has odd length; 29-bit OBD ids start 18DA/18DB.
  if (l.length % 2 === 1) return "can11";
  if (/^18D[AB]/.test(l)) return "can29";
  return ctx.isCan === true ? "can29" : "legacy";
}

function assembleWithHeaders(lines: string[], ctx: FrameContext): ObdMessage[] {
  const out: ObdMessage[] = [];
  // Per-ECU ISO-TP reassembly state.
  const partial = new Map<string, { total: number; bytes: number[]; index: number }>();

  for (const original of lines) {
    const l = original.replace(/\s+/g, "").toUpperCase();
    if (!/^[0-9A-F]+$/.test(l)) continue;
    const kind = classifyHeaderLine(l, ctx);

    if (kind === "legacy") {
      const b = hexToBytes(l);
      if (!b || b.length < 5) continue; // 3 header bytes + >=1 data + checksum
      out.push({ ecu: hex2(b[2]!), bytes: b.slice(3, -1) });
      continue;
    }

    const idLen = kind === "can11" ? 3 : 8;
    if (l.length < idLen + 2) continue;
    const ecu = l.slice(0, idLen);
    const b = hexToBytes(l.slice(idLen));
    if (!b || b.length === 0) continue;
    const pci = b[0]!;
    const frameType = pci >> 4;

    if (frameType === 0x0) {
      const len = pci & 0x0f;
      out.push({ ecu, bytes: b.slice(1, 1 + len) });
    } else if (frameType === 0x1) {
      if (b.length < 2) continue;
      const total = ((pci & 0x0f) << 8) | b[1]!;
      partial.set(ecu, { total, bytes: b.slice(2), index: 0 });
    } else if (frameType === 0x2) {
      const p = partial.get(ecu);
      if (!p) continue; // consecutive frame without a first frame: drop
      const seq = pci & 0x0f;
      const expected = (p.index + 1) & 0x0f;
      if (seq !== expected) {
        partial.delete(ecu); // lost a frame: drop the message rather than corrupt it
        continue;
      }
      p.index = seq;
      p.bytes.push(...b.slice(1));
      if (p.bytes.length >= p.total) {
        out.push({ ecu, bytes: p.bytes.slice(0, p.total) });
        partial.delete(ecu);
      }
    }
    // frameType 3 = flow control: ignore
  }
  return out;
}

/** Engine ECU first: 7E8 (CAN 11-bit), 18DAF110 (29-bit), 10 (legacy). */
const ENGINE_ECUS = ["7E8", "18DAF110", "10"];

/**
 * Pick the message answering `mode`/`pid` (response service byte = 0x40 + mode,
 * second byte echoes the PID). Prefers the engine ECU when headers are on.
 */
export function selectResponse(messages: ObdMessage[], mode: number, pid: number | null): ObdMessage | null {
  const matching = messages.filter(
    (m) => m.bytes[0] === 0x40 + mode && (pid === null || m.bytes[1] === pid),
  );
  if (matching.length === 0) return null;
  for (const ecu of ENGINE_ECUS) {
    const m = matching.find((x) => x.ecu === ecu);
    if (m) return m;
  }
  return matching[0] ?? null;
}

export function hex2(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, "0");
}
