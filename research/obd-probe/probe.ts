#!/usr/bin/env node
/**
 * Remiel OBD probe: read-only ELM327 test from a laptop.
 *
 *   node probe.ts --list-ports
 *   node probe.ts --port COM5 [--baud 38400] [--duration 60] [--out out/my-car.jsonl]
 *   node probe.ts --simulate [--sim-scenario idle|drive] [--duration 10]
 *   node probe.ts --replay out/my-car.jsonl
 *
 * Only allow-listed read-only commands can be sent (src/elm327/allowlist.ts).
 */

import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Elm327Session } from "./src/elm327/session.ts";
import type { ObdTransport } from "./src/elm327/transport.ts";
import { ALL_KEYS, PID_BY_KEY, type TelemetryKey } from "./src/elm327/pids.ts";
import { decodeExchange } from "./src/elm327/decode.ts";
import { DEFAULT_FRAME_CONTEXT } from "./src/elm327/response.ts";
import { redactVin } from "./src/elm327/vin.ts";
import { RealObdProvider } from "./src/providers/real-obd.ts";
import { ReplayTelemetryProvider } from "./src/providers/replay.ts";
import { parseTranscript, verifyTranscript } from "./src/providers/transcript.ts";
import type { Reading, TranscriptEntry, TranscriptHeader } from "./src/providers/types.ts";
import { FakeElm327 } from "./src/sim/fake-elm327.ts";

const TOOL = "remiel-obd-probe 0.1.0";
const HERE = path.dirname(fileURLToPath(import.meta.url));

const HELP = `
Remiel OBD probe (read-only ELM327 test)

  node probe.ts --list-ports                 list COM ports, mark Bluetooth SPP ones
  node probe.ts --port COM5 [options]        test a real adapter
  node probe.ts --simulate [options]         same flow against a built-in fake ELM327
  node probe.ts --replay FILE [--speed N]    re-decode and summarise a transcript

Options:
  --baud N          first baud rate to try (default 38400; then 9600, 115200)
  --duration S      seconds of polling at ~1 Hz (default 60)
  --interval MS     poll interval (default 1000)
  --out FILE        transcript JSONL (default out/obd-<timestamp>.jsonl)
  --headers         use ATH1 (shows which ECU answered); default ATH0
  --full-vin        keep the full VIN in the transcript (default: serial masked)
  --sim-scenario    idle | drive (simulate only; default idle)
  --help

SAFETY: car parked, parking brake on, ignition ON or engine idling. Never while
driving. The probe stops polling if the car reports speed > 3 km/h.
Only read-only commands can be sent: AT init, modes 01/02/03/07/09.
`;

type Args = {
  "list-ports"?: boolean;
  port?: string;
  baud?: string;
  duration?: string;
  interval?: string;
  out?: string;
  simulate?: boolean;
  "sim-scenario"?: string;
  headers?: boolean;
  "full-vin"?: boolean;
  replay?: string;
  speed?: string;
  help?: boolean;
};

function parse(): Args {
  try {
    return parseArgs({
      options: {
        "list-ports": { type: "boolean" },
        port: { type: "string" },
        baud: { type: "string" },
        duration: { type: "string" },
        interval: { type: "string" },
        out: { type: "string" },
        simulate: { type: "boolean" },
        "sim-scenario": { type: "string" },
        headers: { type: "boolean" },
        "full-vin": { type: "boolean" },
        replay: { type: "string" },
        speed: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
    }).values as Args;
  } catch (e) {
    console.error(String((e as Error).message));
    console.error(HELP);
    process.exit(1);
  }
}

const num = (v: string | undefined, def: number, name: string): number => {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    console.error(`--${name} must be a positive number`);
    process.exit(1);
  }
  return n;
};

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function fmtReading(r: Reading): string {
  const short: Record<TelemetryKey, string> = {
    speed_kmh: "speed",
    rpm: "rpm",
    coolant_c: "coolant",
    engine_load_pct: "load",
    maf_gps: "MAF",
    throttle_pct: "thr",
    fuel_level_pct: "fuel",
    ecu_voltage_v: "ECU",
    adapter_voltage_v: "adapter",
    fuel_rate_lph: "fuel-rate",
  };
  return r.value === null ? `${short[r.key]} n/a(${r.reason})` : `${short[r.key]} ${r.value} ${r.unit}`;
}

// ---------------------------------------------------------------------------

async function listPorts(): Promise<void> {
  const { listSerialPorts } = await import("./src/transports/serialport.ts");
  const ports = await listSerialPorts();
  if (ports.length === 0) {
    console.log("No serial ports found. Pair the adapter in Windows Bluetooth settings first (PIN 1234 or 0000).");
    return;
  }
  console.log("Serial ports:\n");
  for (const p of ports) {
    const tag =
      p.kind === "bt-spp-outgoing" ? "BT SPP outgoing  <- candidate"
      : p.kind === "bt-spp-incoming" ? "BT SPP incoming  (not this one)"
      : p.kind === "usb-serial" ? "USB serial       <- candidate if a USB ELM327 cable"
      : "other";
    const name = p.btName ? `"${p.btName}"` : "";
    console.log(`  ${p.path.padEnd(7)} ${tag.padEnd(48)} ${name} ${p.btAddress ?? ""}`.trimEnd());
  }
  console.log(
    "\nUse the OUTGOING Bluetooth port whose name looks like OBDII / OBD2 / V-LINK / ELM327 / Vgate / KONNWEI." +
      "\nNo such port? The adapter may be BLE (Bluetooth 4.0): see docs/hardware_test_plan.md, section A.",
  );
}

async function openReal(port: string, firstBaud: number, log: (e: TranscriptEntry) => void, t0: number): Promise<{ transport: ObdTransport; baud: number }> {
  const { openSerialTransport } = await import("./src/transports/serialport.ts");
  const bauds = [...new Set([firstBaud, 38400, 9600, 115200])];
  let lastErr: unknown = null;
  for (const baud of bauds) {
    let transport: ObdTransport;
    try {
      console.log(`Opening ${port} @ ${baud}... (Bluetooth may take up to ~10 s to connect)`);
      transport = await openSerialTransport(port, baud);
    } catch (e) {
      lastErr = e;
      const msg = (e as Error).message;
      console.log(`  open failed: ${msg}`);
      if (/121|semaphore|timeout/i.test(msg)) console.log("  hint: adapter not reachable. Is it plugged in, ignition ON, paired, within 2 m?");
      if (/access|denied|busy/i.test(msg)) console.log("  hint: port in use. Close other OBD apps/terminals and retry.");
      if (/file not found|cannot find|does not exist/i.test(msg)) console.log("  hint: wrong port name. Run --list-ports.");
      // Bluetooth ports ignore baud; an open failure will not be fixed by another rate.
      break;
    }
    // Identify with ATI (never a bare CR: that would repeat the adapter's previous command).
    const s = new Elm327Session(transport, { defaultTimeoutMs: 2500 });
    const ex = await s.execute("ATI");
    await s.detach();
    const d = decodeExchange("ATI", ex.raw, DEFAULT_FRAME_CONTEXT, { timedOut: ex.timedOut });
    log({ t_ms: Math.round(performance.now() - t0), phase: "init", cycle: null, cmd: "ATI", raw: ex.raw, status: d.status, pid: null, key: null, value: d.value, unit: null, ms: ex.durationMs, ...(d.reason ? { reason: d.reason } : {}) });
    const text = typeof d.value === "string" ? d.value : "";
    if (!ex.timedOut && (/ELM|OBD|STN|OK|v\d/i.test(text) || /ELM/i.test(ex.raw))) {
      console.log(`  adapter answered ATI: ${JSON.stringify(text)}`);
      return { transport, baud };
    }
    console.log(`  no sensible reply at ${baud} (${ex.timedOut ? "timeout" : JSON.stringify(ex.raw.slice(0, 40))}), trying next rate`);
    await transport.close();
    await new Promise((r) => setTimeout(r, 500));
  }
  throw lastErr ?? new Error("adapter did not answer ATI at any baud rate");
}

async function runProbe(a: Args): Promise<number> {
  const simulate = !!a.simulate;
  const durationS = num(a.duration, simulate ? 10 : 60, "duration");
  const intervalMs = num(a.interval, 1000, "interval");
  const headers = !!a.headers;
  const scenario = a["sim-scenario"] === "drive" ? "drive" : "idle";
  if (!simulate && !a.port) {
    console.error("Need --port COMx (see --list-ports) or --simulate.");
    return 1;
  }
  const out = path.resolve(a.out ?? path.join(HERE, "out", `obd-${simulate ? "sim-" : ""}${stamp()}.jsonl`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const fd = fs.openSync(out, "w");
  const writeLine = (o: object) => fs.writeSync(fd, JSON.stringify(o) + "\n");

  console.log(`\n${TOOL}${simulate ? "  [SIMULATION: fake ELM327, synthetic data]" : ""}`);
  console.log("SAFETY: parked, parking brake on, ignition ON / idling. Do not drive during the test.\n");

  const t0 = performance.now();
  const transcript: TranscriptEntry[] = [];
  const log = (e: TranscriptEntry) => {
    const entry =
      e.cmd === "0902" && !a["full-vin"] && typeof e.value === "string"
        ? { ...e, raw: "<redacted>", value: redactVin(e.value), redacted: true }
        : e;
    transcript.push(entry);
    writeLine(entry);
  };

  let transport: ObdTransport;
  let baud: number | null = null;
  const header: TranscriptHeader & Record<string, unknown> = {
    type: "header",
    format: "remiel-obd-transcript",
    version: 1,
    synthetic: simulate,
    recorded_at: new Date().toISOString(),
    tool: TOOL,
    transport: simulate ? `simulated (${scenario})` : `serial ${a.port}`,
    headers,
    keys: [...ALL_KEYS],
    interval_ms: intervalMs,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    ...(simulate ? { note: "Fake ELM327. Values are synthetic, not from a car." } : {}),
  };
  writeLine(header);

  try {
    if (simulate) {
      transport = new FakeElm327({ scenario, latencyMs: 15, chunked: true, seed: 7 });
    } else {
      const r = await openReal(a.port!, num(a.baud, 38400, "baud"), log, t0);
      transport = r.transport;
      baud = r.baud;
      writeLine({ type: "link", port: a.port, baud });
    }
  } catch (e) {
    console.error(`\nCould not talk to the adapter: ${(e as Error).message}`);
    writeLine({ type: "summary", ok: false, error: (e as Error).message });
    fs.closeSync(fd);
    console.log(`Transcript (for us, even on failure): ${out}`);
    return 2;
  }

  const provider = new RealObdProvider(transport, {
    headers,
    intervalMs,
    synthetic: simulate,
    onTranscript: log,
    clock: { now: () => performance.now() - 0 },
  });
  // Align transcript time with the ATI probe above.
  void t0;

  console.log("Initialising adapter (ATZ, ATE0, ATL0, ATS0, ATH, ATAT1, ATSP0, ATI, AT@1, ATRV, 0100, ATDPN)...");
  const started = await provider.connect();
  const caps = started.capabilities;
  const ad = caps.adapter;
  writeLine({ type: "adapter", ...(ad ?? {}) });
  if (ad) {
    console.log(`  banner      : ${ad.banner ?? "-"}`);
    console.log(`  ATI         : ${ad.ati ?? "-"}`);
    console.log(`  AT@1        : ${ad.at1 ?? "- (not supported: typical for clones)"}`);
    console.log(`  ATRV        : ${ad.voltage !== null ? ad.voltage + " V" : "-"}`);
    console.log(`  protocol    : ${ad.protocol ? `${ad.protocol.dpn} = ${ad.protocol.name}` : "-"}`);
    console.log(`  "?" answers : ${ad.unsupportedAt.length ? ad.unsupportedAt.join(", ") : "none"}`);
  }

  let stoppedReason = "duration reached";
  let exitCode = 0;

  if (!started.ok) {
    console.log(`\n${started.error}`);
    if (ad && !ad.vehicleConnected) {
      console.log("  hints: ignition ON (or engine idling)? adapter fully seated in the OBD port? wait 10 s and retry.");
      exitCode = 3;
      stoppedReason = "vehicle not responding";
    } else {
      exitCode = 2;
      stoppedReason = "adapter not responding";
    }
  } else {
    const sup = ALL_KEYS.filter((k) => caps.keys[k] === "supported");
    const uns = ALL_KEYS.filter((k) => caps.keys[k] === "unsupported");
    const pids = provider.supportedPids ? [...provider.supportedPids].map((p) => p.toString(16).toUpperCase().padStart(2, "0")) : [];
    console.log(`\nVehicle supports ${pids.length} Mode 01 PIDs: ${pids.join(" ")}`);
    console.log(`  our keys supported  : ${sup.join(", ") || "none"}`);
    console.log(`  our keys unsupported: ${uns.join(", ") || "none"} (will be reported as null, never guessed)`);

    const vin = await provider.readVin();
    console.log(`\nVIN (0902)   : ${vin.vin ? (a["full-vin"] ? vin.vin : redactVin(vin.vin) + "  (serial masked)") : `n/a (${"reason" in vin ? vin.reason : "?"})`}`);
    const dtc = await provider.readDtcs();
    if (dtc.stored) {
      console.log(`DTC stored 03: ${dtc.stored.length ? dtc.stored.join(", ") : "none"}`);
      console.log(`DTC pending 07: ${dtc.pending ? (dtc.pending.length ? dtc.pending.join(", ") : "none") : "n/a"}`);
      console.log("  (read only: codes are NOT cleared)");
    } else {
      console.log(`DTC          : n/a (${dtc.reason}${dtc.detail ? ": " + dtc.detail : ""})`);
    }

    console.log(`\nPolling ${sup.length} supported values for ${durationS} s at ~${(1000 / intervalMs).toFixed(1)} Hz. Ctrl+C to stop early.\n`);
    if (simulate) console.log("  (simulation: the speed > 3 km/h stop guard is off so the synthetic 'drive' scenario can record; it is always on for a real adapter)\n");
    let moving = 0;
    let stop!: (why: string) => void;
    const stopped = new Promise<string>((r) => (stop = r));
    const unsub = provider.subscribe((batch) => {
      const t = Math.round((performance.now() - t0) / 1000);
      console.log(`[${String(t).padStart(4)}s] ` + batch.map(fmtReading).join(" | "));
      const sp = batch.find((r) => r.key === "speed_kmh");
      if (!simulate && sp && sp.value !== null && sp.value > 3) {
        moving++;
        if (moving >= 2) stop("vehicle moving: test must be done parked");
      } else moving = 0;
    });
    provider.onStatus((s) => {
      if (s.type === "degraded") console.log(`  ! ${s.consecutiveFailures} poll cycle(s) without any answer`);
      if (s.type === "reinitialized") console.log("  ! adapter re-initialised");
      if (s.type === "disconnected") stop(`adapter lost: ${s.error}`);
    });
    const onSigint = () => stop("stopped by user (Ctrl+C)");
    process.once("SIGINT", onSigint);
    const timer = setTimeout(() => stop("duration reached"), durationS * 1000);
    provider.startPolling();
    stoppedReason = await stopped;
    clearTimeout(timer);
    process.removeListener("SIGINT", onSigint);
    unsub();
    if (stoppedReason.startsWith("vehicle moving")) {
      console.log("\n!!! Speed > 3 km/h reported. Polling stopped. Do this test only with the car parked. !!!");
    }

    writeLine({ type: "dtc", ...dtc });
    writeLine({ type: "vin", vin: vin.vin ? (a["full-vin"] ? vin.vin : redactVin(vin.vin)) : null, redacted: !a["full-vin"] });
  }

  await provider.stop();
  const cycles = transcript.filter((e) => e.phase === "poll").reduce((m, e) => Math.max(m, (e.cycle ?? -1) + 1), 0);
  const perKey: Record<string, { ok: number; nulls: Record<string, number>; min: number | null; max: number | null }> = {};
  for (const e of transcript) {
    if (e.phase !== "poll" || !e.key) continue;
    const s = (perKey[e.key] ??= { ok: 0, nulls: {}, min: null, max: null });
    if (typeof e.value === "number") {
      s.ok++;
      s.min = s.min === null ? e.value : Math.min(s.min, e.value);
      s.max = s.max === null ? e.value : Math.max(s.max, e.value);
    } else {
      const r = e.reason ?? "error";
      s.nulls[r] = (s.nulls[r] ?? 0) + 1;
    }
  }
  const avgMs = (() => {
    const p = transcript.filter((e) => e.phase === "poll");
    return p.length ? Math.round(p.reduce((a, e) => a + e.ms, 0) / p.length) : null;
  })();
  writeLine({
    type: "summary",
    ok: exitCode === 0,
    stopped: stoppedReason,
    cycles,
    exchanges: transcript.length,
    avg_cmd_ms: avgMs,
    baud,
    support: caps.keys,
    per_key: perKey,
  });
  fs.closeSync(fd);

  console.log(`\nStopped: ${stoppedReason}. ${cycles} poll cycles, ${transcript.length} commands, avg ${avgMs ?? "-"} ms/command.`);
  for (const k of ALL_KEYS) {
    const s = perKey[k];
    if (!s) continue;
    const nulls = Object.entries(s.nulls).map(([r, n]) => `${r}:${n}`).join(" ");
    console.log(`  ${k.padEnd(18)} ok ${String(s.ok).padStart(4)}  ${s.min !== null ? `[${s.min} .. ${s.max}] ${PID_BY_KEY.get(k)!.unit}` : ""} ${nulls ? "null " + nulls : ""}`.trimEnd());
  }

  // The transcript must replay with identical values.
  const check = verifyTranscript(parseTranscript(fs.readFileSync(out, "utf8")));
  console.log(`\nReplay self-check: ${check.ok ? "OK" : "MISMATCH"} (${check.checked} exchanges re-decoded, ${check.skipped} redacted)`);
  if (!check.ok) console.log(JSON.stringify(check.mismatches.slice(0, 5), null, 2));
  console.log(`Transcript: ${out}`);
  if (!simulate) console.log("Please send this file to the team (it contains no personal data except the masked VIN).");
  return exitCode !== 0 ? exitCode : check.ok ? 0 : 4;
}

async function runReplay(file: string, speedArg: string | undefined): Promise<number> {
  const text = fs.readFileSync(file, "utf8");
  const speed = speedArg ? num(speedArg, 1, "speed") : Number.POSITIVE_INFINITY;
  const rp = new ReplayTelemetryProvider(text, { speed });
  const t = rp.transcript;
  console.log(`Transcript ${file}`);
  console.log(`  header   : ${t.header ? `${t.header.tool}, ${t.header.recorded_at}, synthetic=${t.header.synthetic}, transport=${t.header.transport}` : "MISSING"}`);
  if (t.errors.length) console.log(`  bad lines: ${t.errors.map((e) => `${e.line}: ${e.error}`).join("; ")}`);
  const caps = rp.capabilities();
  console.log(`  support  : ${ALL_KEYS.map((k) => `${k}=${caps.keys[k]}`).join(", ")}`);
  console.log(`  DTC      : ${JSON.stringify(await rp.readDtcs())}`);
  console.log(`  VIN      : ${JSON.stringify(await rp.readVin())}`);
  const v = rp.verify();
  console.log(`  verify   : ${v.ok ? "OK" : "MISMATCH"} (${v.checked} checked, ${v.skipped} redacted)`);
  for (const m of v.mismatches.slice(0, 10)) console.log(`    t=${m.t_ms} ${m.cmd} ${m.field}: recorded ${JSON.stringify(m.recorded)} vs decoded ${JSON.stringify(m.decoded)}`);
  if (Number.isFinite(speed)) {
    console.log(`\nPlaying at ${speed}x...`);
    rp.subscribe((b) => console.log("  " + b.map(fmtReading).join(" | ")));
    await rp.start();
    await rp.done;
  } else {
    const batches = rp.replayAll();
    console.log(`  cycles   : ${batches.length}`);
    for (const b of batches.slice(0, 3)) console.log("    " + b.map(fmtReading).join(" | "));
    if (batches.length > 3) console.log("    ...");
  }
  return v.ok ? 0 : 4;
}

async function main(): Promise<void> {
  const a = parse();
  if (a.help || process.argv.length <= 2) {
    console.log(HELP);
    return;
  }
  let code = 0;
  try {
    if (a["list-ports"]) await listPorts();
    else if (a.replay) code = await runReplay(a.replay, a.speed);
    else code = await runProbe(a);
  } catch (e) {
    console.error(`Error: ${(e as Error).stack ?? e}`);
    code = 1;
  }
  process.exitCode = code;
}

await main();
