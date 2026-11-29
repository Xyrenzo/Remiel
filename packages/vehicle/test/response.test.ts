import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleMessages, parseResponse, selectResponse, type FrameContext } from "../src/elm327/response.ts";

const OFF: FrameContext = { headers: false, canIdBits: null, isCan: null };
const CAN11: FrameContext = { headers: true, canIdBits: 11, isCan: true };
const CAN29: FrameContext = { headers: true, canIdBits: 29, isCan: true };
const LEGACY: FrameContext = { headers: true, canIdBits: null, isCan: false };

test("echo line is removed, prompt stripped", () => {
  const r = parseResponse("010D\r41 0D 3C \r\r>", "010D");
  assert.equal(r.status, "ok");
  assert.deepEqual(r.lines, ["41 0D 3C"]);
});

test("echo removal ignores spaces/case; ATE0 reply without echo is untouched", () => {
  assert.deepEqual(parseResponse("01 0d\r41 0D 3C\r>", "010D").lines, ["41 0D 3C"]);
  assert.deepEqual(parseResponse("41 0D 3C\r\r>", "010D").lines, ["41 0D 3C"]);
});

test("SEARCHING... on its own line and glued to data", () => {
  const a = parseResponse("0100\rSEARCHING...\r41 00 BE 1F A8 13\r\r>", "0100");
  assert.equal(a.status, "ok");
  assert.equal(a.searching, true);
  assert.deepEqual(a.lines, ["41 00 BE 1F A8 13"]);
  const b = parseResponse("SEARCHING...41 00 BE 1F A8 13\r>", "0100");
  assert.equal(b.searching, true);
  assert.deepEqual(b.lines, ["41 00 BE 1F A8 13"]);
});

test("NO DATA", () => {
  const r = parseResponse("NO DATA\r\r>", "015E");
  assert.equal(r.status, "no_data");
  assert.equal(r.error, null);
});

test("NO DATA mixed with a data line from another ECU keeps the data", () => {
  const r = parseResponse("41 0D 3C\rNO DATA\r>", "010D");
  assert.equal(r.status, "ok");
  assert.deepEqual(r.lines, ["41 0D 3C"]);
});

test("'?' = unknown command (clone gap)", () => {
  const r = parseResponse("?\r\r>", "AT@1");
  assert.equal(r.status, "unknown_command");
  assert.equal(r.error, "?");
});

test("UNABLE TO CONNECT (ignition off / no protocol)", () => {
  const r = parseResponse("0100\rSEARCHING...\rUNABLE TO CONNECT\r\r>", "0100");
  assert.equal(r.status, "unable_to_connect");
  assert.equal(r.searching, true);
});

test("BUS INIT: ...OK then data, and BUS INIT: ...ERROR", () => {
  const ok = parseResponse("BUS INIT: ...OK\r41 00 BE 1F A8 13\r\r>", "0100");
  assert.equal(ok.status, "ok");
  assert.match(ok.busInit ?? "", /BUS INIT/);
  assert.deepEqual(ok.lines, ["41 00 BE 1F A8 13"]);
  const bad = parseResponse("BUS INIT: ...ERROR\r\r>", "0100");
  assert.equal(bad.status, "error");
  assert.equal(bad.error, "BUS INIT ERROR");
});

test("STOPPED", () => {
  assert.equal(parseResponse("STOPPED\r\r>", "010C").status, "stopped");
});

test("adapter error tokens", () => {
  assert.equal(parseResponse("CAN ERROR\r>", "0100").error, "CAN ERROR");
  assert.equal(parseResponse("BUFFER FULL\r>", "0902").error, "BUFFER FULL");
  assert.equal(parseResponse("ERR94\r>", "0100").error, "ERR94");
});

test("bare prompt / empty reply is no_data, never ok", () => {
  assert.equal(parseResponse(">", "010D").status, "no_data");
  assert.equal(parseResponse("", "010D").status, "no_data");
});

test("NUL bytes and CRLF are tolerated", () => {
  const r = parseResponse("\u0000\u0000410D3C\r\n\r\n>", "010D");
  assert.deepEqual(r.lines, ["410D3C"]);
});

test("headers off: single frame, with and without spaces (ATS0)", () => {
  assert.deepEqual(assembleMessages(["41 0D 3C"], OFF), [{ ecu: null, bytes: [0x41, 0x0d, 0x3c] }]);
  assert.deepEqual(assembleMessages(["410D3C"], OFF), [{ ecu: null, bytes: [0x41, 0x0d, 0x3c] }]);
});

test("headers on: CAN 11-bit and 29-bit single frames", () => {
  assert.deepEqual(assembleMessages(["7E8 03 41 0D 3C"], CAN11), [{ ecu: "7E8", bytes: [0x41, 0x0d, 0x3c] }]);
  assert.deepEqual(assembleMessages(["7E803410D3C"], CAN11), [{ ecu: "7E8", bytes: [0x41, 0x0d, 0x3c] }]);
  assert.deepEqual(assembleMessages(["18 DA F1 10 03 41 0D 3C"], CAN29), [{ ecu: "18DAF110", bytes: [0x41, 0x0d, 0x3c] }]);
});

test("headers on: unknown protocol uses length heuristic", () => {
  const ctx: FrameContext = { headers: true, canIdBits: null, isCan: null };
  assert.equal(assembleMessages(["7E8 03 41 0D 3C"], ctx)[0]!.ecu, "7E8");
  assert.equal(assembleMessages(["18DAF110 03 41 0D 3C"], ctx)[0]!.ecu, "18DAF110");
});

test("headers on: legacy (ISO 9141 / KWP / J1850) strips 3 header bytes and checksum", () => {
  assert.deepEqual(assembleMessages(["48 6B 10 41 0D 3C 5E"], LEGACY), [{ ecu: "10", bytes: [0x41, 0x0d, 0x3c] }]);
});

test("multi-ECU reply: selectResponse prefers the engine ECU 7E8", () => {
  const msgs = assembleMessages(["7E9 03 41 0D 00", "7E8 03 41 0D 3C"], CAN11);
  assert.equal(msgs.length, 2);
  assert.deepEqual(selectResponse(msgs, 0x01, 0x0d), { ecu: "7E8", bytes: [0x41, 0x0d, 0x3c] });
  assert.equal(selectResponse(msgs, 0x01, 0x0c), null);
});

const VIN_HEX = ["31 44 34", "47 50 30 30 52 35 35", "42 31 32 33 34 35 36"];

test("multi-frame headers off (ISO-TP count line + indexed frames)", () => {
  const msgs = assembleMessages(["014", `0: 49 02 01 ${VIN_HEX[0]}`, `1: ${VIN_HEX[1]}`, `2: ${VIN_HEX[2]}`], OFF);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0]!.bytes.length, 0x14);
  assert.deepEqual(msgs[0]!.bytes.slice(0, 3), [0x49, 0x02, 0x01]);
});

test("multi-frame headers on (first frame + consecutive frames, padding cut)", () => {
  const msgs = assembleMessages(
    [`7E8 10 14 49 02 01 ${VIN_HEX[0]}`, `7E8 21 ${VIN_HEX[1]}`, `7E8 22 ${VIN_HEX[2]}`],
    CAN11,
  );
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0]!.ecu, "7E8");
  assert.equal(msgs[0]!.bytes.length, 0x14);
});

test("multi-frame with a lost consecutive frame is dropped, not corrupted", () => {
  const msgs = assembleMessages([`7E8 10 14 49 02 01 ${VIN_HEX[0]}`, `7E8 22 ${VIN_HEX[2]}`], CAN11);
  assert.deepEqual(msgs, []);
});

test("non-hex junk lines are skipped", () => {
  assert.deepEqual(assembleMessages(["OK", "ELM327 v1.5", "41 0D 3C"], OFF), [{ ecu: null, bytes: [0x41, 0x0d, 0x3c] }]);
});
