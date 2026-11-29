/** ATDPN ("describe protocol by number") decoding. Table from the ELM327 datasheet (AT SP). */

import type { FrameContext } from "./response.ts";

export interface ProtocolInfo {
  /** Raw ATDPN reply, e.g. "A6". */
  dpn: string;
  /** "A" prefix: chosen by automatic search. */
  auto: boolean;
  /** Protocol number 0-9, A-C. */
  number: string;
  name: string;
  isCan: boolean | null;
  canIdBits: 11 | 29 | null;
}

const PROTOCOLS: Record<string, { name: string; isCan: boolean | null; canIdBits: 11 | 29 | null }> = {
  "0": { name: "Automatic (not yet determined)", isCan: null, canIdBits: null },
  "1": { name: "SAE J1850 PWM (41.6 kbaud)", isCan: false, canIdBits: null },
  "2": { name: "SAE J1850 VPW (10.4 kbaud)", isCan: false, canIdBits: null },
  "3": { name: "ISO 9141-2 (5 baud init, 10.4 kbaud)", isCan: false, canIdBits: null },
  "4": { name: "ISO 14230-4 KWP (5 baud init, 10.4 kbaud)", isCan: false, canIdBits: null },
  "5": { name: "ISO 14230-4 KWP (fast init, 10.4 kbaud)", isCan: false, canIdBits: null },
  "6": { name: "ISO 15765-4 CAN (11 bit ID, 500 kbaud)", isCan: true, canIdBits: 11 },
  "7": { name: "ISO 15765-4 CAN (29 bit ID, 500 kbaud)", isCan: true, canIdBits: 29 },
  "8": { name: "ISO 15765-4 CAN (11 bit ID, 250 kbaud)", isCan: true, canIdBits: 11 },
  "9": { name: "ISO 15765-4 CAN (29 bit ID, 250 kbaud)", isCan: true, canIdBits: 29 },
  A: { name: "SAE J1939 CAN (29 bit ID, 250 kbaud)", isCan: true, canIdBits: 29 },
  B: { name: "USER1 CAN (11 bit ID, 125 kbaud)", isCan: true, canIdBits: 11 },
  C: { name: "USER2 CAN (11 bit ID, 50 kbaud)", isCan: true, canIdBits: 11 },
};

export function decodeDpn(text: string): ProtocolInfo | null {
  const t = text.replace(/\s+/g, "").toUpperCase();
  const m = /^(A?)([0-9A-C])$/.exec(t);
  if (!m) return null;
  const p = PROTOCOLS[m[2]];
  return { dpn: t, auto: m[1] === "A", number: m[2], name: p.name, isCan: p.isCan, canIdBits: p.canIdBits };
}

export function frameContextFor(headers: boolean, protocol: ProtocolInfo | null): FrameContext {
  return { headers, isCan: protocol?.isCan ?? null, canIdBits: protocol?.canIdBits ?? null };
}
