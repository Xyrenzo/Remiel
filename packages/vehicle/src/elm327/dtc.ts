/**
 * Diagnostic Trouble Codes from Mode 03 (stored) and Mode 07 (pending). READ ONLY.
 *
 * Each DTC is 2 bytes (A, B):
 *   A7..A6  category  00=P (powertrain) 01=C (chassis) 10=B (body) 11=U (network)
 *   A5..A4  first digit 0..3
 *   A3..A0  second digit (hex nibble)
 *   B7..B4  third digit, B3..B0 fourth digit
 * e.g. 01 33 -> P0133, 41 23 -> C0123, C1 00 -> U0100.
 *
 * Framing differs by protocol:
 *   CAN (ISO 15765-4): 43 <count> <A B> <A B> ...   (may be multi-frame)
 *   J1850 / ISO 9141 / KWP: 43 <A B> <A B> <A B>    (3 codes per line, 00 00 padding, no count)
 */

import type { ObdMessage } from "./response.ts";

const CATEGORY = ["P", "C", "B", "U"] as const;

export function decodeDtc(a: number, b: number): string {
  const cat = CATEGORY[(a >> 6) & 0x03];
  const d1 = (a >> 4) & 0x03;
  const d2 = (a & 0x0f).toString(16).toUpperCase();
  const d34 = b.toString(16).toUpperCase().padStart(2, "0");
  return `${cat}${d1}${d2}${d34}`;
}

/**
 * Decode all DTCs from the messages answering a Mode 03 or 07 request.
 * `isCan` null = guess: with a count byte the payload after the service byte has odd length.
 * Returns codes de-duplicated across ECUs, in order of appearance.
 */
export function decodeDtcMessages(messages: ObdMessage[], mode: 0x03 | 0x07, isCan: boolean | null): string[] {
  const service = 0x40 + mode;
  const codes: string[] = [];
  for (const m of messages) {
    if (m.bytes[0] !== service) continue;
    let payload = m.bytes.slice(1);
    const hasCount = isCan === true || (isCan === null && payload.length % 2 === 1);
    if (hasCount) {
      const count = payload[0] ?? 0;
      payload = payload.slice(1, 1 + count * 2);
    }
    for (let i = 0; i + 1 < payload.length; i += 2) {
      const a = payload[i]!;
      const b = payload[i + 1]!;
      if (a === 0 && b === 0) continue; // padding, "no code"
      const code = decodeDtc(a, b);
      if (!codes.includes(code)) codes.push(code);
    }
  }
  return codes;
}
