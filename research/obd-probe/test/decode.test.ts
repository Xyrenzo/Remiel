import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeExchange } from "../src/elm327/decode.ts";
import { decodeSupportBitmask, parseAtrv } from "../src/elm327/pids.ts";
import { decodeDtc, decodeDtcMessages } from "../src/elm327/dtc.ts";
import { decodeVinMessages, redactVin } from "../src/elm327/vin.ts";
import { assembleMessages, type FrameContext } from "../src/elm327/response.ts";

const OFF: FrameContext = { headers: false, canIdBits: null, isCan: true };
const CAN11: FrameContext = { headers: true, canIdBits: 11, isCan: true };
const LEG: FrameContext = { headers: false, canIdBits: null, isCan: false };

const val = (cmd: string, raw: string, ctx = OFF) => decodeExchange(cmd, raw, ctx);

// --- PID support bitmask --------------------------------------------------

test("0100 bitmask BE 1F A8 13 (SAE J1979 / Wikipedia example)", () => {
  assert.deepEqual(
    decodeSupportBitmask(0x00, [0xbe, 0x1f, 0xa8, 0x13]),
    [0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x15, 0x1c, 0x1f, 0x20],
  );
});

test("0120 / 0140 block offsets", () => {
  assert.deepEqual(decodeSupportBitmask(0x20, [0x80, 0x00, 0x00, 0x01]), [0x21, 0x40]);
  assert.deepEqual(decodeSupportBitmask(0x40, [0x40, 0x00, 0x00, 0x00]), [0x42]);
  assert.deepEqual(decodeSupportBitmask(0x40, [0, 0, 0, 0]), []);
});

test("decodeExchange 0100 returns the PID list; union across ECUs with headers", () => {
  assert.deepEqual(val("0100", "41 00 80 00 00 01\r>").value, [0x01, 0x20]);
  const d = val("0100", "7E8 06 41 00 80 00 00 00\r7E9 06 41 00 00 08 00 00\r>", CAN11);
  assert.deepEqual(d.value, [0x01, 0x0d]);
});

test("0100 with a short bitmask is an error, not a guess", () => {
  const d = val("0100", "41 00 BE\r>");
  assert.equal(d.value, null);
  assert.equal(d.reason, "error");
});

// --- Mode 01 decoders -----------------------------------------------------

const cases: Array<[string, string, number, string]> = [
  ["010D", "41 0D 3C", 60, "km/h"],
  ["010C", "41 0C 1A F8", 1726, "rpm"],
  ["010C", "41 0C 0C 80", 800, "rpm"],
  ["012F", "41 2F 80", 50.2, "%"],
  ["0105", "41 05 7B", 83, "°C"],
  ["0105", "41 05 00", -40, "°C"],
  ["0104", "41 04 33", 20, "%"],
  ["015E", "41 5E 00 64", 5, "L/h"],
  ["0110", "41 10 01 2C", 3, "g/s"],
  ["0111", "41 11 FF", 100, "%"],
  ["0142", "41 42 37 E6", 14.31, "V"],
];
for (const [cmd, line, want, unit] of cases) {
  test(`decode ${cmd} "${line}" = ${want} ${unit}`, () => {
    const d = val(cmd, line + "\r\r>");
    assert.equal(d.status, "ok");
    assert.equal(d.value, want);
    assert.equal(d.unit, unit);
  });
}

test("same PID decoded with headers on (7E8) and with echo + SEARCHING", () => {
  assert.equal(val("010D", "7E8 03 41 0D 3C\r>", CAN11).value, 60);
  assert.equal(val("010D", "010D\rSEARCHING...\r41 0D 3C\r>").value, 60);
});

test("ATRV", () => {
  assert.equal(parseAtrv("12.6V"), 12.6);
  assert.equal(parseAtrv("14.23V"), 14.23);
  assert.equal(parseAtrv("V"), null);
  assert.equal(parseAtrv("ERROR"), null);
  const d = val("ATRV", "12.6V\r\r>");
  assert.equal(d.key, "adapter_voltage_v");
  assert.equal(d.value, 12.6);
  const bad = val("ATRV", "OK\r>");
  assert.equal(bad.value, null);
  assert.equal(bad.reason, "error");
});

test("unsupported / failed PIDs are null with a reason, never a number", () => {
  const nd = val("015E", "NO DATA\r\r>");
  assert.deepEqual([nd.value, nd.reason], [null, "no_data"]);
  const short = val("010C", "41 0C 1A\r>");
  assert.deepEqual([short.value, short.reason], [null, "error"]);
  const wrongPid = val("010D", "41 0C 1A F8\r>");
  assert.deepEqual([wrongPid.value, wrongPid.reason], [null, "error"]);
  const to = decodeExchange("010D", "", OFF, { timedOut: true });
  assert.deepEqual([to.value, to.reason], [null, "timeout"]);
  const ut = val("0100", "UNABLE TO CONNECT\r>");
  assert.deepEqual([ut.value, ut.reason], [null, "error"]);
  const q = val("AT@1", "?\r>");
  assert.deepEqual([q.value, q.reason], [null, "unsupported"]);
});

// --- DTCs -------------------------------------------------------------------

test("decodeDtc category and digits", () => {
  assert.equal(decodeDtc(0x01, 0x33), "P0133");
  assert.equal(decodeDtc(0x04, 0x20), "P0420");
  assert.equal(decodeDtc(0x41, 0x23), "C0123");
  assert.equal(decodeDtc(0x81, 0x01), "B0101");
  assert.equal(decodeDtc(0xc1, 0x23), "U0123");
  assert.equal(decodeDtc(0x31, 0x5a), "P315A");
});

test("mode 03 CAN (count byte), headers off and on", () => {
  assert.deepEqual(val("03", "43 02 01 33 04 20\r>").value, ["P0133", "P0420"]);
  assert.deepEqual(val("03", "7E8 06 43 02 01 33 04 20\r>", CAN11).value, ["P0133", "P0420"]);
});

test("mode 03 legacy (no count byte, 00 00 padding)", () => {
  assert.deepEqual(val("03", "43 01 33 04 20 00 00\r>", LEG).value, ["P0133", "P0420"]);
  const msgs = assembleMessages(["43 01 33 00 00 00 00"], LEG);
  assert.deepEqual(decodeDtcMessages(msgs, 0x03, false), ["P0133"]);
});

test("mode 03 multi-frame (4 codes over ISO-TP)", () => {
  const raw = "00A\r0: 43 04 01 33 04 20\r1: 01 71 C1 23 00 00 00\r>";
  assert.deepEqual(val("03", raw).value, ["P0133", "P0420", "P0171", "U0123"]);
});

test("mode 07 none pending, and codes de-duplicated across ECUs", () => {
  assert.deepEqual(val("07", "47 00\r>").value, []);
  assert.deepEqual(val("07", "7E8 04 47 01 01 33\r7E9 04 47 01 01 33\r>", CAN11).value, ["P0133"]);
});

test("mode 03 NO DATA is null, not an empty list", () => {
  const d = val("03", "NO DATA\r>");
  assert.equal(d.value, null);
  assert.equal(d.reason, "no_data");
});

// --- VIN --------------------------------------------------------------------

const VIN = "1D4GP00R55B123456";

test("VIN 0902 CAN multi-frame, headers off", () => {
  const raw = "014\r0: 49 02 01 31 44 34\r1: 47 50 30 30 52 35 35\r2: 42 31 32 33 34 35 36\r\r>";
  const d = val("0902", raw);
  assert.equal(d.value, VIN);
  assert.equal(d.unit, null); // valid ISO 3779 VIN
});

test("VIN 0902 CAN multi-frame, headers on", () => {
  const raw = "7E8 10 14 49 02 01 31 44 34\r7E8 21 47 50 30 30 52 35 35\r7E8 22 42 31 32 33 34 35 36\r>";
  assert.equal(val("0902", raw, CAN11).value, VIN);
});

test("VIN 0902 legacy 5-line form (out-of-order lines are sorted)", () => {
  const lines = [
    "49 02 03 30 30 52 35",
    "49 02 01 00 00 00 31",
    "49 02 02 44 34 47 50",
    "49 02 04 35 42 31 32",
    "49 02 05 33 34 35 36",
  ];
  assert.deepEqual(decodeVinMessages(assembleMessages(lines, LEG)), { vin: VIN, valid: true });
});

test("VIN with invalid characters is flagged, not silently trusted", () => {
  const d = val("0902", "014\r0: 49 02 01 4F 4F 4F\r1: 47 50 30 30 52 35 35\r2: 42 31 32 33 34 35 36\r>");
  assert.equal(d.unit, "unvalidated");
});

test("VIN NO DATA -> null", () => {
  const d = val("0902", "NO DATA\r>");
  assert.equal(d.value, null);
});

test("redactVin keeps WMI/VDS/year/plant, masks serial", () => {
  assert.equal(redactVin(VIN), "1D4GP00R55B******");
});
