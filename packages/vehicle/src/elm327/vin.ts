/**
 * VIN from Mode 09 PID 02. READ ONLY.
 *
 * CAN: one ISO-TP message  49 02 01 <17 ASCII bytes>
 * Legacy (J1850/ISO 9141/KWP): 5 lines  49 02 <seq 01..05> <4 bytes>, first line padded with 00 00 00.
 */

import type { ObdMessage } from "./response.ts";

/** ISO 3779: 17 chars, digits and capital letters except I, O, Q. */
export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

export type VinDecode = { vin: string; valid: boolean } | null;

export function decodeVinMessages(messages: ObdMessage[]): VinDecode {
  const vinMsgs = messages.filter((m) => m.bytes[0] === 0x49 && m.bytes[1] === 0x02);
  if (vinMsgs.length === 0) return null;

  // Prefer a single long (CAN) message; otherwise stitch legacy lines by sequence number.
  let chars: number[];
  const long = vinMsgs.find((m) => m.bytes.length >= 3 + 17);
  if (long) {
    chars = long.bytes.slice(3);
  } else {
    const byEcu = new Map<string, ObdMessage[]>();
    for (const m of vinMsgs) {
      const k = m.ecu ?? "";
      byEcu.set(k, [...(byEcu.get(k) ?? []), m]);
    }
    const first = byEcu.values().next().value;
    if (!first) return null;
    chars = first
      .slice()
      .sort((x, y) => (x.bytes[2] ?? 0) - (y.bytes[2] ?? 0))
      .flatMap((m) => m.bytes.slice(3));
  }

  const text = chars
    .filter((c) => c !== 0x00)
    .map((c) => String.fromCharCode(c))
    .join("")
    .trim();
  if (!text) return null;
  const vin = text.length > 17 ? text.slice(-17) : text;
  return { vin, valid: VIN_RE.test(vin) };
}

/**
 * Keep the first 11 characters (manufacturer, vehicle attributes, model year,
 * plant: what we need for make/model/year) and mask the serial number.
 */
export function redactVin(vin: string): string {
  return vin.length <= 11 ? vin : vin.slice(0, 11) + "*".repeat(vin.length - 11);
}
