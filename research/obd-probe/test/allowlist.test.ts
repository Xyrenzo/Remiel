import { test } from "node:test";
import assert from "node:assert/strict";
import { ForbiddenObdCommandError, assertAllowed, isAllowed } from "../src/elm327/allowlist.ts";
import { Elm327Session } from "../src/elm327/session.ts";
import type { ObdTransport } from "../src/elm327/transport.ts";

const ALLOWED = [
  "ATZ", "ATE0", "ATL0", "ATS0", "ATH0", "ATH1", "ATSP0", "ATDPN", "ATRV", "ATI", "AT@1",
  "ATAT0", "ATAT1", "ATAT2", "ATST32", "ATSTFF",
  "0100", "0120", "010D", "010C", "012F", "0105", "0104", "015E", "0110", "0111", "0142",
  "020C00", "020200", "03", "07", "0902", "0900", "at z", "01 0d", "atsp0",
];

const FORBIDDEN = [
  // Mode 04 clear DTCs / MIL, Mode 08 actuator control, other non-read modes
  "04", "0400", "08", "0801", "0501", "0601", "0A",
  // UDS services
  "10", "1003", "1002", "11", "1101", "14", "14FFFFFF", "27", "2701", "2E", "2EF19012", "2F", "2F0101",
  "31", "3101FF00", "34", "35", "36", "37", "3D", "3E", "22F190", "19", "28", "85",
  // Dangerous / non-volatile / bus-changing AT commands
  "AT@3", "AT@3 ABCDEF", "ATPP", "ATPP0CSV00", "ATPPS", "ATWS", "ATBRD", "ATBRD08", "ATBRT", "ATD",
  "ATSH7E0", "ATCRA7E8", "ATMA", "ATSP6", "ATSP1", "ATTP6", "ATST00", "ATE1", "ATCS",
  // STN extensions, malformed, injection attempts
  "STI", "STSBR", "", " ", "010", "01", "010D00", "0300", "09", "0902FF",
  "0100\r04", "0100\n04", "010D\t", "АТZ" /* Cyrillic А, Т */, "ATZ;04", "x".repeat(40),
];

test("allow-list accepts exactly the read-only set", () => {
  for (const c of ALLOWED) assert.equal(isAllowed(c), true, `should allow ${JSON.stringify(c)}`);
});

test("allow-list rejects modes 04/08, UDS services, EEPROM/baud AT commands, injection", () => {
  for (const c of FORBIDDEN) {
    assert.throws(() => assertAllowed(c), ForbiddenObdCommandError, `should reject ${JSON.stringify(c)}`);
  }
});

test("canonical form: spaces removed, upper-cased, parsed mode/pid", () => {
  assert.deepEqual(assertAllowed("01 0d"), { kind: "obd", text: "010D", mode: 1, pid: 0x0d, frame: null });
  assert.deepEqual(assertAllowed("02 0C 00"), { kind: "obd", text: "020C00", mode: 2, pid: 0x0c, frame: 0 });
  assert.deepEqual(assertAllowed("at rv"), { kind: "at", text: "ATRV", name: "RV" });
});

/** Transport that records every write. */
function spyTransport(): ObdTransport & { writes: string[] } {
  const subs = new Set<(b: Uint8Array) => void>();
  const writes: string[] = [];
  return {
    writes,
    description: "spy",
    async write(bytes) {
      const s = new TextDecoder().decode(bytes);
      writes.push(s);
      queueMicrotask(() => {
        for (const cb of subs) cb(new TextEncoder().encode("41 0D 00\r\r>"));
      });
    },
    onData(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async close() {},
  };
}

test("session rejects forbidden commands BEFORE any transport write", async () => {
  const t = spyTransport();
  const s = new Elm327Session(t, { drainMs: 0 });
  for (const c of ["04", "0400", "08", "1101", "2701", "3101FF00", "AT@3", "ATPP0CSV00", "ATWS", "ATBRD08", "0100\r04"]) {
    await assert.rejects(s.execute(c), ForbiddenObdCommandError);
  }
  assert.deepEqual(t.writes, []);
  const ok = await s.execute("010D");
  assert.equal(ok.timedOut, false);
  assert.deepEqual(t.writes, ["010D\r"]);
  await s.close?.();
});
