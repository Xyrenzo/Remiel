# OBD-PoC progress (agent OBD-PoC, resumed run)

Scope: `research/obd-probe/` + `docs/hardware_test_plan.md`. Read-only telemetry only. Not committed.
Updated: 2026-11-28 (UTC+5), Node v24.16.0, Windows 11.

| # | Step | Status |
|---|------|--------|
| 0 | Review existing code (elm327 core, providers, sim, serial transport, probe.ts) | done |
| 1 | Node 24 runs `.ts` directly (no flags); `tsc -p .` clean | done (fixed 1 type error: VIN `reason` print in probe.ts) |
| 2 | `--simulate` end-to-end (idle + drive) and `--replay` | done, summary below |
| 3 | `--list-ports` on this Windows box | done (lists BT SPP in/out ports, marks outgoing as candidates) |
| 4 | Unit + integration tests (node:test) | done: 61/61 pass, ~12 s |
| 5 | `README.md` with exact commands | done |
| 6 | `docs/hardware_test_plan.md` (RU): adapter ID, safety, laptop test, phone tests, info to send | done |
| 7 | Real adapter + real car | **pending user** (see hardware_test_plan.md C, E) |

## Tests (`npm test`)

- `test/response.test.ts` (21): echo, `SEARCHING...` (own line and glued), `NO DATA` (alone and mixed with data),
  `?`, `UNABLE TO CONNECT`, `BUS INIT: ...OK/ERROR`, `STOPPED`, error tokens, bare `>`, NUL/CRLF;
  headers off/on (CAN 11-bit, 29-bit, heuristic, legacy ISO 9141), ATS0 compact, multi-ECU selection,
  ISO-TP multi-frame headers off/on, lost consecutive frame dropped.
- `test/decode.test.ts` (30): PID bitmask 0100/0120/0140 (+ multi-ECU union, short mask = error);
  010D 010C 012F 0105 0104 015E 0110 0111 0142 ATRV; null+reason for NO DATA/short/wrong PID/timeout/
  UNABLE TO CONNECT/`?`; DTC 03/07 CAN, legacy, multi-frame, de-dup, NO DATA; VIN 0902 CAN headers off/on,
  legacy 5-line, invalid VIN flagged, redaction.
- `test/allowlist.test.ts` (4): full allowed set accepted; Mode 04/08/05/06/0A, UDS 10 11 14 19 22 27 28 2E 2F
  31 34-37 3D 3E 85, AT@3, ATPP*, ATWS, ATBRD/ATBRT, ATD, ATSH, ATMA, ATSPn≠0, ATST00, STN, CR/LF/tab
  injection, Cyrillic look-alikes, empty line all rejected; `Elm327Session` rejects them with zero transport writes.
- `test/integration.test.ts` (6): fake ELM327 end-to-end for CAN 11-bit (headers off/on), CAN 29-bit,
  ISO 9141-2 → unsupported 015E is `null/unsupported`, DTC + VIN read, fake's independent tripwire empty,
  every received command matches the read-only grammar, JSONL → `ReplayTelemetryProvider` verify OK and
  identical readings; ignition off → no invented values; silent PID → `timeout`, other PIDs continue.

## Simulate summary (`node probe.ts --simulate --duration 10 --out out/sim-idle.jsonl`, exit 0)

```
banner ELM327 v1.5 | AT@1 "?" (clone) | ATRV 14 V | protocol A6 = ISO 15765-4 CAN (11 bit, 500 kbaud)
Vehicle supports 37 Mode 01 PIDs; our keys supported: load, coolant, rpm, speed, MAF, throttle,
  fuel level, ECU voltage, adapter voltage; unsupported: fuel_rate_lph -> null, never guessed
VIN 1D4GP00R55B****** (serial masked) | DTC stored P0133, P0420 | pending none (not cleared)
10 poll cycles, 107 commands, avg 56 ms/command
  engine_load_pct 20.39..23.92 %   coolant_c 70..72 °C   rpm 779.5..834.5   speed 0..0 km/h
  maf_gps 3.03..3.38 g/s   throttle 14.9..15.69 %   fuel 46.67..48.24 %   ECU 14.175..14.248 V   ATRV 14..14.2 V
Replay self-check: OK (106 exchanges re-decoded, 1 redacted)
```

Drive scenario (`--sim-scenario drive`): speed 58..69 km/h, replay OK. `--replay out/sim-idle.jsonl`: verify OK,
support/DTC/VIN reconstructed from the file alone.

## Changes in this run

- `probe.ts`: type fix for VIN print; explicit notice that the speed > 3 km/h stop guard is off only in `--simulate`.
- Added `test/*.test.ts`, `README.md`, `PROGRESS.md`, `docs/hardware_test_plan.md`.

## Known limits / follow-ups

- BLE and Wi-Fi ELM327 are not supported by `probe.ts` (Windows COM/SPP only). BLE goes through the phone PoC.
- Live and replay batches order keys differently (replay appends unsupported keys last); values are identical.
  Consumers should index by `key`, not position.
- `--simulate` uses a clone-like fake (`AT@1`/`ATAT1` → `?`); real-clone quirks still need a real transcript.
