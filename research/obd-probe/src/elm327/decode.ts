/**
 * One decoder for every exchange (command + raw reply). The live provider and
 * the replay provider both call this, so a replay file also tests the decoder.
 *
 * Rule: no fabricated values. Anything we cannot decode is `value: null` with a reason.
 */

import { assembleMessages, parseResponse, selectResponse, type FrameContext, type ResponseStatus } from "./response.ts";
import { PID_BY_CMD, SUPPORT_BLOCKS, decodeSupportBitmask, parseAtrv, type TelemetryKey } from "./pids.ts";
import { decodeDtcMessages } from "./dtc.ts";
import { decodeVinMessages } from "./vin.ts";
import { decodeDpn } from "./protocol.ts";

export type NullReason =
  | "unsupported" // vehicle (support bitmask) or adapter ("?") does not support it
  | "no_data" // NO DATA: asked, nothing came back
  | "timeout" // no prompt within the application timeout
  | "error" // bus/adapter error or malformed reply
  | "not_entered"; // manual provider: the user has not typed a value

export type DecodedValue = number | string | string[] | number[] | null;

export interface Decoded {
  status: ResponseStatus;
  /** Telemetry key for Mode 01 PIDs and ATRV, else null. */
  key: TelemetryKey | null;
  /** "010D", "0100", "03", "0902", ... null for AT commands. */
  pid: string | null;
  value: DecodedValue;
  unit: string | null;
  reason?: NullReason;
  /** Human-readable cause for a null (error token, "malformed reply"...). */
  detail?: string;
}

export interface DecodeOptions {
  timedOut?: boolean;
}

function reasonFor(status: ResponseStatus): NullReason {
  switch (status) {
    case "no_data":
      return "no_data";
    case "timeout":
      return "timeout";
    default:
      return "error";
  }
}

export function decodeExchange(cmd: string, raw: string, ctx: FrameContext, opts: DecodeOptions = {}): Decoded {
  const c = cmd.replace(/\s+/g, "").toUpperCase();
  const parsed = parseResponse(raw, c);
  const status: ResponseStatus = opts.timedOut ? "timeout" : parsed.status;
  const def = PID_BY_CMD.get(c);
  const key = def?.key ?? null;
  const unit = def?.unit ?? null;
  const isAt = c.startsWith("AT");
  const pid = isAt ? null : c;

  const fail = (reason: NullReason, detail?: string, s: ResponseStatus = status): Decoded => ({
    status: s,
    key,
    pid,
    value: null,
    unit,
    reason,
    ...(detail ? { detail } : {}),
  });

  if (status !== "ok") {
    if (isAt && status === "unknown_command") return fail("unsupported", "adapter replied '?'");
    return fail(reasonFor(status), parsed.error ?? undefined);
  }

  // --- AT commands -------------------------------------------------------
  if (isAt) {
    const text = parsed.lines.join(" ").trim();
    if (c === "ATRV") {
      const v = parseAtrv(text);
      return v === null ? fail("error", `unparseable ATRV reply ${JSON.stringify(text)}`, "error") : { status, key, pid, value: v, unit };
    }
    if (c === "ATDPN") {
      const p = decodeDpn(text);
      return { status, key, pid, value: p ? p.dpn : text, unit: null };
    }
    return { status, key, pid, value: text, unit: null };
  }

  const messages = assembleMessages(parsed.lines, ctx);
  const mode = parseInt(c.slice(0, 2), 16);

  // --- Mode 01 support bitmasks -----------------------------------------
  if (mode === 0x01 && c.length === 4) {
    const p = parseInt(c.slice(2), 16);
    if (SUPPORT_BLOCKS.includes(p)) {
      // Union across ECUs: a PID is usable if any ECU reports it.
      const all = messages.filter((m) => m.bytes[0] === 0x41 && m.bytes[1] === p && m.bytes.length >= 6);
      if (all.length === 0) return fail("error", "no 41-xx reply with 4 data bytes", "error");
      const set = new Set<number>();
      for (const m of all) for (const x of decodeSupportBitmask(p, m.bytes.slice(2, 6))) set.add(x);
      return { status, key: null, pid, value: [...set].sort((a, b) => a - b), unit: null };
    }
  }

  // --- Mode 01 telemetry PIDs -------------------------------------------
  if (def && def.pid !== null) {
    const m = selectResponse(messages, 0x01, def.pid);
    if (!m) return fail("error", "no reply matching 41 " + c.slice(2), "error");
    const data = m.bytes.slice(2, 2 + def.dataBytes);
    if (data.length < def.dataBytes) return fail("error", "reply too short", "error");
    return { status, key, pid, value: def.decode(data), unit };
  }

  // --- DTCs ---------------------------------------------------------------
  if (c === "03" || c === "07") {
    const service = 0x40 + mode;
    if (!messages.some((m) => m.bytes[0] === service)) return fail("error", `no ${service.toString(16)} reply`, "error");
    return { status, key: null, pid, value: decodeDtcMessages(messages, mode as 0x03 | 0x07, ctx.isCan), unit: null };
  }

  // --- VIN ----------------------------------------------------------------
  if (c === "0902") {
    const v = decodeVinMessages(messages);
    if (!v) return fail("error", "no 49 02 reply", "error");
    return { status, key: null, pid, value: v.vin, unit: v.valid ? null : "unvalidated" };
  }

  // --- Anything else allowed (other 01/02/09 PIDs): keep raw hex payloads ---
  return { status, key: null, pid, value: messages.map((m) => m.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("")), unit: null };
}
