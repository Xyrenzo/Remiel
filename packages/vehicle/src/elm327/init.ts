/**
 * Safe initialisation and PID discovery. Only allow-listed commands are used
 * (Elm327Session enforces it anyway).
 */

import type { Elm327Session, Exchange } from "./session.ts";
import { decodeExchange } from "./decode.ts";
import { decodeDpn, frameContextFor, type ProtocolInfo } from "./protocol.ts";
import { SUPPORT_BLOCKS } from "./pids.ts";
import type { FrameContext } from "./response.ts";

import type { AdapterInfo } from "../../../contracts/src/vehicle.ts";
export type { AdapterInfo };

export class AdapterNotRespondingError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "AdapterNotRespondingError";
  }
}

export interface InitOptions {
  headers?: boolean;
  /** Timeout for the first 0100 (protocol search can take several seconds). */
  searchTimeoutMs?: number;
}

export interface InitResult {
  adapter: AdapterInfo;
  frame: FrameContext;
  /** The 0100 exchange, reused by discovery. */
  first0100: Exchange | null;
}

const textOf = (ex: Exchange): string | null =>
  ex.response.status === "ok" ? ex.response.lines.join(" ").trim() || null : null;

export async function initializeElm327(session: Elm327Session, opts: InitOptions = {}): Promise<InitResult> {
  const headers = opts.headers ?? false;
  const unsupportedAt: string[] = [];

  // 1. Reset. Retry once: some clones drop the first command after the port opens.
  let z = await session.execute("ATZ", { timeoutMs: 4000 });
  if (z.timedOut) z = await session.execute("ATZ", { timeoutMs: 4000 });
  if (z.timedOut) throw new AdapterNotRespondingError("no '>' prompt after ATZ (wrong port/baud, adapter unpowered?)");
  const banner = textOf(z);

  // 2. Formatting. "?" is tolerated: the parser copes with echo/spaces/linefeeds anyway.
  for (const cmd of ["ATE0", "ATL0", "ATS0", headers ? "ATH1" : "ATH0", "ATAT1", "ATSP0"]) {
    const ex = await session.execute(cmd);
    if (ex.response.status === "unknown_command") unsupportedAt.push(cmd);
  }

  // 3. Identification.
  const ati = textOf(await session.execute("ATI"));
  const at1ex = await session.execute("AT@1");
  if (at1ex.response.status === "unknown_command") unsupportedAt.push("AT@1");
  const at1 = textOf(at1ex);
  const rv = await session.execute("ATRV");
  if (rv.response.status === "unknown_command") unsupportedAt.push("ATRV");
  const rvDecoded = decodeExchange("ATRV", rv.raw, frameContextFor(headers, null), { timedOut: rv.timedOut });
  const voltage = typeof rvDecoded.value === "number" ? rvDecoded.value : null;

  // 4. First OBD request triggers the protocol search (SEARCHING...).
  const first = await session.execute("0100", { timeoutMs: opts.searchTimeoutMs ?? 15000 });

  // 5. Which protocol won.
  const dpnEx = await session.execute("ATDPN");
  const protocol = dpnEx.response.status === "ok" ? decodeDpn(dpnEx.response.lines.join("")) : null;

  const frame = frameContextFor(headers, protocol);
  const support = decodeExchange("0100", first.raw, frame, { timedOut: first.timedOut });
  const vehicleConnected = Array.isArray(support.value);
  const vehicleError = vehicleConnected ? null : (support.detail ?? support.status);

  return {
    adapter: { banner, ati, at1, voltage, unsupportedAt, headers, vehicleConnected, vehicleError, protocol },
    frame,
    first0100: first,
  };
}

export interface DiscoveryResult {
  /** Supported Mode 01 PIDs (union across ECUs). */
  supported: Set<number>;
  /** Support blocks queried and what came back. */
  blocks: Array<{ cmd: string; status: string; pids: number[] | null }>;
}

/** Walk 0100 -> 0120 -> 0140 ... while the "next block supported" bit is set. */
export async function discoverPids(
  session: Elm327Session,
  frame: FrameContext,
  first0100: Exchange | null,
): Promise<DiscoveryResult> {
  const supported = new Set<number>();
  const blocks: DiscoveryResult["blocks"] = [];

  for (const base of SUPPORT_BLOCKS) {
    const cmd = "01" + base.toString(16).toUpperCase().padStart(2, "0");
    const ex = base === 0 && first0100 ? first0100 : await session.execute(cmd, { timeoutMs: 3000 });
    const d = decodeExchange(cmd, ex.raw, frame, { timedOut: ex.timedOut });
    const pids = Array.isArray(d.value) ? (d.value as number[]) : null;
    blocks.push({ cmd, status: d.status, pids });
    if (!pids) break;
    for (const p of pids) supported.add(p);
    if (!pids.includes(base + 0x20)) break; // next block not supported
  }
  return { supported, blocks };
}
