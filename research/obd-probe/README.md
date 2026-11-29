# Remiel OBD probe (Phase 0 PoC, read-only)

ELM327 / OBD-II protocol core, telemetry providers (real OBD, replay, manual) and a
laptop CLI to test a real adapter against a real car. Track: SafeTrip Mangystau.

**Read-only by construction.** Every command goes through a parser-based allow-list
(`src/elm327/allowlist.ts`) inside `Elm327Session.execute()` before any byte reaches
the transport. Allowed: `ATZ ATE0 ATL0 ATS0 ATH0/1 ATSP0 ATDPN ATRV ATI AT@1 ATAT0-2 ATSTxx`
and OBD modes `01` (current data), `02` (freeze frame), `03` (stored DTC), `07`
(pending DTC), `09` (vehicle info, VIN). Everything else is rejected, including
Mode 04 (clear DTC), Mode 08, all UDS services (`10 11 14 27 2E 2F 31 34-37 3D` ...),
`AT@3`, `ATPP*`, `ATWS`, `ATBRD`, and CR/LF injection. The fake adapter has its own
independent tripwire list. Both are unit-tested.

Unsupported or failed values are `{ value: null, reason }` (`unsupported`, `no_data`,
`timeout`, `error`), never a guessed number.

## Requirements

- Node.js **24+** (runs `.ts` directly: erasable TypeScript, no flags, no build step)
- Windows: `serialport` (optional dependency, already in `node_modules`) for real COM ports

```powershell
cd research\obd-probe
npm install          # only if node_modules is missing
```

## Commands

```powershell
# Unit + integration tests (node:test, 61 tests)
npm test
# Type check
npm run typecheck

# Simulated end-to-end run against the built-in fake ELM327 (no hardware)
node probe.ts --simulate --duration 10 --out out\sim.jsonl
node probe.ts --simulate --sim-scenario drive --duration 30 --out out\sim-drive.jsonl

# List COM ports (marks Bluetooth SPP outgoing ports as candidates)
node probe.ts --list-ports

# Real adapter (car parked, parking brake on, ignition ON or idling outdoors)
node probe.ts --port COM5 --duration 60 --out out\my-car.jsonl
node probe.ts --port COM5 --baud 38400 --duration 60 --headers --out out\my-car-h.jsonl

# Re-decode / replay a transcript (the --out file doubles as a replay file)
node probe.ts --replay out\my-car.jsonl
node probe.ts --replay out\my-car.jsonl --speed 5
```

Options: `--baud N` first rate to try (default 38400, then 9600, 115200; Bluetooth
SPP ports ignore baud), `--duration S` (default 60), `--interval MS` (default 1000),
`--headers` (ATH1, shows which ECU answered), `--full-vin` (default: VIN serial masked
in the transcript), `--sim-scenario idle|drive`.

Real-adapter safety: polling stops automatically after two cycles with speed > 3 km/h.
(In `--simulate` the guard is off so the synthetic drive scenario can record.)

Exit codes: 0 ok, 1 crash / bad arguments, 2 adapter not responding (wrong port, adapter off), 3 adapter OK but vehicle not responding (ignition off, UNABLE TO CONNECT), 4 replay self-check mismatch.

## Transcript format (`--out`, JSONL)

Line 1 `{"type":"header","format":"remiel-obd-transcript","version":1,...}`, then one
line per exchange `{t_ms, phase, cycle, cmd, raw, status, key, value, unit, reason?, ms}`
with the exact adapter bytes in `raw`, plus `link`, `dtc`, `vin`, `summary` lines.
`ReplayTelemetryProvider` re-decodes `raw` with the same decoder and checks that every
recorded value matches (the probe prints `Replay self-check: OK`).

## Layout

| Path | What |
|------|------|
| `src/elm327/allowlist.ts` | read-only allow-list (parser, not deny-list) |
| `src/elm327/response.ts` | reply parser: echo, `SEARCHING...`, `NO DATA`, `?`, `UNABLE TO CONNECT`, `BUS INIT`, `STOPPED`, errors, prompt; CAN 11/29-bit headers, ISO-TP multi-frame, legacy |
| `src/elm327/pids.ts`, `decode.ts` | PID table + formulas (0104 0105 010C 010D 0110 0111 012F 0142 015E, ATRV), support bitmasks |
| `src/elm327/dtc.ts`, `vin.ts` | Mode 03/07 DTC, Mode 09 PID 02 VIN (CAN + legacy), VIN redaction |
| `src/elm327/session.ts`, `init.ts` | serialised command session, init sequence, PID discovery |
| `src/providers/` | `RealObdProvider`, `ReplayTelemetryProvider`, `ManualInputProvider`, transcript I/O |
| `src/sim/fake-elm327.ts` | simulated ELM327 + vehicle (clone quirks, chunked replies, ignition off, silent PIDs) |
| `src/transports/serialport.ts` | Windows COM / Bluetooth SPP transport |
| `test/` | node:test suites |

Field test procedure for the user (Russian): `docs/hardware_test_plan.md`.
