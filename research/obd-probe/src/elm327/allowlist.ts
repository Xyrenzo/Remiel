/**
 * Read-only command allow-list for ELM327 / OBD-II.
 *
 * SAFETY CONTRACT: every byte written to an adapter goes through `assertAllowed()`
 * first (see `Elm327Session`). This is an allow-list built on a parser, not a
 * deny-list. A command that does not parse into one of the shapes below is
 * rejected, including anything we did not think of.
 *
 * Allowed:
 *   AT (volatile config + identification only):
 *     ATZ, ATI, AT@1, ATE0, ATL0, ATS0, ATH0, ATH1, ATSP0, ATDPN, ATRV,
 *     ATAT0/ATAT1/ATAT2, ATSTxx (xx = 01..FF, response timeout in 4 ms steps)
 *   OBD-II service (mode) requests, one PID per request:
 *     01 PID     current data                     e.g. 010D
 *     02 PID FR  freeze frame data (read-only)    e.g. 020C00
 *     03         stored DTCs                      03
 *     07         pending DTCs                     07
 *     09 PID     vehicle information (VIN, ...)   e.g. 0902
 *
 * Never allowed (non-exhaustive, all rejected because they are not in the list):
 *   04 clear DTCs, 05/06 test results, 08 actuator control, 0A permanent DTCs,
 *   any UDS service (10 session, 11 reset, 14 clear, 19, 22, 27 security access,
 *   28, 2E write DID, 2F IO control, 31 routine, 34-37 transfer, 3D write memory,
 *   3E, 85), AT@3 (one-time EEPROM write), ATPP (EEPROM params), ATBRD/ATBRT
 *   (baud), ATWS, ATD, ATSH/ATCRA/ATCF/ATCM (headers/filters), ATMA/ATMR/ATMT
 *   (monitor), ATSPn with n != 0, ATTPn, STxx (STN extensions), the empty line
 *   (a bare CR repeats the previous command, which could be anything).
 */

export type AllowedCommand =
  | { kind: "at"; text: string; name: AtName }
  | { kind: "obd"; text: string; mode: number; pid: number | null; frame: number | null };

export type AtName =
  | "Z" | "I" | "@1" | "E0" | "L0" | "S0" | "H0" | "H1" | "SP0" | "DPN" | "RV"
  | "AT0" | "AT1" | "AT2" | "ST";

export class ForbiddenObdCommandError extends Error {
  readonly command: string;
  readonly why: string;
  constructor(command: string, why: string) {
    super(`Forbidden OBD/ELM327 command ${JSON.stringify(command)}: ${why}`);
    this.name = "ForbiddenObdCommandError";
    this.command = command;
    this.why = why;
  }
}

/** Exact AT commands (after normalisation: upper-case, no whitespace). */
const AT_EXACT: ReadonlyMap<string, AtName> = new Map<string, AtName>([
  ["ATZ", "Z"],
  ["ATI", "I"],
  ["AT@1", "@1"],
  ["ATE0", "E0"],
  ["ATL0", "L0"],
  ["ATS0", "S0"],
  ["ATH0", "H0"],
  ["ATH1", "H1"],
  ["ATSP0", "SP0"],
  ["ATDPN", "DPN"],
  ["ATRV", "RV"],
  ["ATAT0", "AT0"],
  ["ATAT1", "AT1"],
  ["ATAT2", "AT2"],
]);

const MAX_RAW_LENGTH = 32;

/**
 * Normalise a command the way the ELM327 does (it ignores spaces and case),
 * but reject anything that is not plain printable ASCII first. Control
 * characters are the main injection risk: "0100\r04" would be two commands.
 */
export function normalizeCommand(raw: string): string {
  if (typeof raw !== "string") throw new ForbiddenObdCommandError(String(raw), "not a string");
  if (raw.length > MAX_RAW_LENGTH) throw new ForbiddenObdCommandError(raw, "too long");
  // Only ASCII letters, digits, '@' and the space character. Tabs, CR, LF, NUL,
  // non-ASCII look-alikes (Cyrillic 'А', Greek 'Τ'...) are all rejected.
  if (!/^[A-Za-z0-9@ ]*$/.test(raw)) {
    throw new ForbiddenObdCommandError(raw, "contains characters outside [A-Za-z0-9@ ]");
  }
  const norm = raw.replace(/ /g, "").toUpperCase();
  if (norm.length === 0) {
    throw new ForbiddenObdCommandError(raw, "empty command (a bare CR repeats the previous command)");
  }
  return norm;
}

/** Parse and validate. Returns the canonical form to send, or throws. */
export function assertAllowed(raw: string): AllowedCommand {
  const text = normalizeCommand(raw);

  if (text.startsWith("AT")) {
    const exact = AT_EXACT.get(text);
    if (exact) return { kind: "at", text, name: exact };
    const st = /^ATST([0-9A-F]{2})$/.exec(text);
    if (st) {
      if (st[1] === "00") throw new ForbiddenObdCommandError(raw, "ATST00 is not a valid timeout");
      return { kind: "at", text, name: "ST" };
    }
    throw new ForbiddenObdCommandError(raw, "AT command not in the read-only allow-list");
  }

  if (!/^[0-9A-F]+$/.test(text)) {
    throw new ForbiddenObdCommandError(raw, "not an AT command and not hex");
  }
  if (text.length % 2 !== 0) {
    throw new ForbiddenObdCommandError(raw, "odd number of hex digits");
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 2) bytes.push(parseInt(text.slice(i, i + 2), 16));
  const mode = bytes[0];

  switch (mode) {
    case 0x01: // current data: exactly one PID
    case 0x09: // vehicle information: exactly one PID
      if (bytes.length !== 2) {
        throw new ForbiddenObdCommandError(raw, `mode ${hex2(mode)} takes exactly one PID byte`);
      }
      return { kind: "obd", text, mode, pid: bytes[1], frame: null };
    case 0x02: // freeze frame: PID + frame number
      if (bytes.length !== 3) {
        throw new ForbiddenObdCommandError(raw, "mode 02 takes a PID byte and a frame byte");
      }
      return { kind: "obd", text, mode, pid: bytes[1], frame: bytes[2] };
    case 0x03: // stored DTCs
    case 0x07: // pending DTCs
      if (bytes.length !== 1) {
        throw new ForbiddenObdCommandError(raw, `mode ${hex2(mode)} takes no data bytes`);
      }
      return { kind: "obd", text, mode, pid: null, frame: null };
    default:
      throw new ForbiddenObdCommandError(raw, `service/mode ${hex2(mode)} is not read-only-allow-listed`);
  }
}

export function isAllowed(raw: string): boolean {
  try {
    assertAllowed(raw);
    return true;
  } catch {
    return false;
  }
}

function hex2(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, "0");
}
