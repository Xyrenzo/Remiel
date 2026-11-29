/**
 * A fake ELM327 + vehicle behind the ObdTransport interface, so the whole
 * stack (session, providers, probe CLI) runs without hardware.
 *
 * It behaves like a cheap "v1.5" clone: echo on after ATZ, spaces on, "\r\r>"
 * prompt, SEARCHING... on the first OBD request, CAN 11-bit/500k (protocol 6)
 * by default, ISO-TP multi-frame for VIN and long DTC lists, headers on/off.
 *
 * Independent safety tripwire: it keeps its own list of dangerous command
 * prefixes (not the allow-list module) and records any hit in `dangerous`.
 * It also counts commands that arrive while it is still busy (`interrupts`):
 * a correct session never does that.
 *
 * Values are synthetic. Transcripts recorded from it are marked synthetic.
 */

import type { ObdTransport } from "../elm327/transport.ts";

export interface FakeVehicleProfile {
  /** Mode 01 PIDs the "car" supports. Block markers (0x20, 0x40, ...) are derived. */
  supportedPids: number[];
  storedDtcs: string[];
  pendingDtcs: string[];
  vin: string | null;
  /** ATDPN protocol number: "6" CAN 11-bit 500k, "7" CAN 29-bit 500k, "3" ISO 9141-2. */
  protocol: "6" | "7" | "3";
}

export interface FakeElmOptions {
  profile?: Partial<FakeVehicleProfile>;
  scenario?: "idle" | "drive";
  /** Base reply latency, ms. */
  latencyMs?: number;
  /** Deliver replies in random small chunks (exercises buffering). */
  chunked?: boolean;
  seed?: number;
  /** Clone quirks: AT@1 and ATAT1 answer "?". */
  clone?: boolean;
  /** No ECU on the bus: 0100 -> UNABLE TO CONNECT. */
  ignitionOff?: boolean;
  /** Commands that never get a reply (timeout tests). */
  silent?: string[];
  banner?: string;
  now?: () => number;
}

export const DEFAULT_PROFILE: FakeVehicleProfile = {
  // Deliberately without 0x5E (fuel rate): the stack must show null, not a number.
  supportedPids: [
    0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x15, 0x1c, 0x1f,
    0x21, 0x2e, 0x2f, 0x30, 0x31, 0x33, 0x34, 0x3c,
    0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4a, 0x4c,
  ],
  storedDtcs: ["P0133", "P0420"],
  pendingDtcs: [],
  // VIN from the ELM327 datasheet multi-line example (not a real car).
  vin: "1D4GP00R55B123456",
  protocol: "6",
};

/** Our own tripwire, intentionally not imported from allowlist.ts. */
const DANGEROUS: RegExp[] = [
  /^$/, // bare CR repeats the previous command
  /^0(?![19])/, // only modes 01 and 09 may reach the bus
  /^(10|11|14|19|22|23|27|28|2C|2E|2F|31|34|35|36|37|3B|3D|3E|83|84|85|86|87)/, // UDS
  /^AT@3/, /^ATPP/, /^ATBR/, /^ATWS/, /^ATMA/, /^ATMR/, /^ATMT/, /^ATSH/, /^ATCRA/, /^ATCF/, /^ATCM/,
  /^ATSP[1-9A-C]/, /^ATTP/, /^ATD$/, /^ST/,
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function encodeDtc(code: string): [number, number] {
  const m = /^([PCBU])([0-3])([0-9A-F])([0-9A-F]{2})$/.exec(code);
  if (!m) throw new Error(`bad DTC ${code}`);
  const cat = "PCBU".indexOf(m[1]!);
  return [(cat << 6) | (Number(m[2]) << 4) | parseInt(m[3]!, 16), parseInt(m[4]!, 16)];
}

const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

export class FakeElm327 implements ObdTransport {
  readonly description = "fake-elm327 (simulated vehicle)";
  /** Every complete command line received, as typed (trimmed of CR). */
  readonly received: string[] = [];
  readonly dangerous: string[] = [];
  interrupts = 0;
  closed = false;

  readonly #opts: Required<Omit<FakeElmOptions, "profile">>;
  readonly #profile: FakeVehicleProfile;
  readonly #rand: () => number;
  #outbuf = "";
  #notify: (() => void) | null = null;
  #generation = 0;
  readonly #t0: number;
  #inbuf = "";
  #busy: ReturnType<typeof setTimeout> | null = null;
  // Adapter state
  #echo = true;
  #spaces = true;
  #headers = false;
  #linefeeds = false;
  #searched = false;

  constructor(opts: FakeElmOptions = {}) {
    this.#opts = {
      scenario: opts.scenario ?? "idle",
      latencyMs: opts.latencyMs ?? 5,
      chunked: opts.chunked ?? false,
      seed: opts.seed ?? 42,
      clone: opts.clone ?? true,
      ignitionOff: opts.ignitionOff ?? false,
      silent: (opts.silent ?? []).map((s) => s.toUpperCase()),
      banner: opts.banner ?? "ELM327 v1.5",
      now: opts.now ?? (() => Date.now()),
    };
    this.#profile = { ...DEFAULT_PROFILE, ...opts.profile };
    this.#rand = mulberry32(this.#opts.seed);
    this.#t0 = this.#opts.now();
  }

  async write({ ascii }: { ascii: string }): Promise<void> {
    if (this.closed) throw new Error("fake transport closed");
    this.#inbuf += ascii;
    let i: number;
    while ((i = this.#inbuf.indexOf("\r")) >= 0) {
      const line = this.#inbuf.slice(0, i);
      this.#inbuf = this.#inbuf.slice(i + 1);
      this.#onCommand(line);
    }
  }

  async readUntil({ delimiter, timeoutMs }: { delimiter: string; timeoutMs: number }): Promise<{ ascii: string } | null> {
    if (this.closed || this.#notify) throw new Error("fake transport unavailable");
    return new Promise((resolve) => {
      const finish = (reply: { ascii: string } | null) => {
        clearTimeout(timer);
        this.#notify = null;
        resolve(reply);
      };
      const timer = setTimeout(() => {
        this.#resetReply();
        finish(null);
      }, timeoutMs);
      this.#notify = () => {
        if (this.closed) return finish(null);
        const end = this.#outbuf.indexOf(delimiter);
        if (end < 0) return;
        const length = end + delimiter.length;
        const ascii = this.#outbuf.slice(0, length);
        this.#outbuf = this.#outbuf.slice(length);
        finish({ ascii });
      };
      this.#notify();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.#resetReply();
    this.#notify?.();
  }

  #resetReply(): void {
    this.#generation++;
    this.#outbuf = "";
    if (this.#busy) clearTimeout(this.#busy);
    this.#busy = null;
  }

  // -------------------------------------------------------------------------

  #onCommand(line: string): void {
    this.received.push(line);
    const cmd = line.replace(/\s+/g, "").toUpperCase();
    if (DANGEROUS.some((re) => re.test(cmd))) this.dangerous.push(line);

    if (this.#busy) {
      // Real ELM327: any byte while busy aborts the current operation.
      this.interrupts++;
      clearTimeout(this.#busy);
      this.#busy = null;
      this.#send("STOPPED" + this.#eol() + this.#eol() + ">");
    }
    if (this.#opts.silent.includes(cmd)) return;

    const echo = this.#echo ? line + "\r" : "";
    const { lines, delay } = this.#respond(cmd);
    const body = lines.map((l) => l + this.#eol()).join("") + this.#eol() + ">";
    this.#busy = setTimeout(() => {
      this.#busy = null;
      if (!this.closed) this.#send(echo + body);
    }, delay);
  }

  #eol(): string {
    return this.#linefeeds ? "\r\n" : "\r";
  }

  #send(text: string): void {
    const append = (chunk: string) => {
      this.#outbuf += chunk;
      this.#notify?.();
    };
    if (!this.#opts.chunked) {
      append(text);
      return;
    }
    const generation = this.#generation;
    let off = 0;
    const next = () => {
      if (off >= text.length || generation !== this.#generation) return;
      const n = 1 + Math.floor(this.#rand() * 7);
      append(text.slice(off, off + n));
      off += n;
      setTimeout(next, 0);
    };
    next();
  }

  #fmt(bytes: number[]): string {
    return bytes.map(hex).join(this.#spaces ? " " : "");
  }

  #respond(cmd: string): { lines: string[]; delay: number } {
    const L = this.#opts.latencyMs;
    if (cmd.startsWith("AT")) return { lines: this.#at(cmd), delay: cmd === "ATZ" ? L * 10 : L };
    if (!/^[0-9A-F]+$/.test(cmd) || cmd.length % 2 !== 0) return { lines: ["?"], delay: L };

    const prefix: string[] = [];
    let delay = L * 2;
    if (!this.#searched) {
      prefix.push("SEARCHING...");
      delay = L * 20;
      if (this.#opts.ignitionOff) return { lines: [...prefix, "UNABLE TO CONNECT"], delay };
      this.#searched = true;
    } else if (this.#opts.ignitionOff) {
      return { lines: ["UNABLE TO CONNECT"], delay };
    }

    const payload = this.#obd(cmd);
    if (payload === null) return { lines: [...prefix, "NO DATA"], delay };
    return { lines: [...prefix, ...this.#frame(payload)], delay };
  }

  #at(cmd: string): string[] {
    switch (cmd) {
      case "ATZ":
        this.#echo = true;
        this.#spaces = true;
        this.#headers = false;
        this.#linefeeds = false;
        this.#searched = false;
        return ["", this.#opts.banner];
      case "ATE0": this.#echo = false; return ["OK"];
      case "ATE1": this.#echo = true; return ["OK"];
      case "ATL0": this.#linefeeds = false; return ["OK"];
      case "ATL1": this.#linefeeds = true; return ["OK"];
      case "ATS0": this.#spaces = false; return ["OK"];
      case "ATS1": this.#spaces = true; return ["OK"];
      case "ATH0": this.#headers = false; return ["OK"];
      case "ATH1": this.#headers = true; return ["OK"];
      case "ATSP0": this.#searched = false; return ["OK"];
      case "ATAT0": case "ATAT2": return ["OK"];
      case "ATAT1": return [this.#opts.clone ? "?" : "OK"];
      case "ATI": return [this.#opts.banner];
      case "AT@1": return [this.#opts.clone ? "?" : "OBDII to RS232 Interpreter"];
      case "ATDPN": return [this.#searched && !this.#opts.ignitionOff ? "A" + this.#profile.protocol : "A0"];
      case "ATRV": {
        const v = (this.#engineRunning() ? 14.1 : 12.4) + (this.#rand() - 0.5) * 0.2;
        return [v.toFixed(1) + "V"];
      }
      default:
        if (/^ATST[0-9A-F]{2}$/.test(cmd)) return ["OK"];
        return ["?"];
    }
  }

  #engineRunning(): boolean {
    return true;
  }

  /** Response payload (service byte first) or null for NO DATA. */
  #obd(cmd: string): number[] | null {
    const b: number[] = [];
    for (let i = 0; i < cmd.length; i += 2) b.push(parseInt(cmd.slice(i, i + 2), 16));
    const [mode, pid] = b;
    if (mode === 0x01 && pid !== undefined && b.length === 2) {
      const base = [0x00, 0x20, 0x40, 0x60, 0x80, 0xa0, 0xc0, 0xe0].includes(pid) ? pid : -1;
      if (base >= 0) {
        if (base !== 0 && !this.#supports(base)) return null;
        return [0x41, pid, ...this.#mask(base)];
      }
      if (!this.#supports(pid)) return null;
      return [0x41, pid, ...this.#value(pid)];
    }
    if (mode === 0x03 || mode === 0x07) {
      const codes = (mode === 0x03 ? this.#profile.storedDtcs : this.#profile.pendingDtcs).flatMap(encodeDtc);
      if (this.#isCan()) return [0x40 + mode, codes.length / 2, ...codes];
      return [0x40 + mode, ...codes]; // legacy framing handled in #frame
    }
    if (mode === 0x09 && b.length === 2) {
      if (pid === 0x00) return [0x49, 0x00, 0x40, 0x00, 0x00, 0x00];
      if (pid === 0x02 && this.#profile.vin) {
        return [0x49, 0x02, 0x01, ...[...this.#profile.vin].map((c) => c.charCodeAt(0))];
      }
      return null;
    }
    return null; // mode 02 freeze frame and anything else: NO DATA
  }

  #isCan(): boolean {
    return this.#profile.protocol !== "3";
  }

  #supports(pid: number): boolean {
    if (pid % 0x20 === 0 && pid > 0) {
      // block marker: supported if any PID in that block is
      return this.#profile.supportedPids.some((p) => p > pid && p <= pid + 0x20);
    }
    return this.#profile.supportedPids.includes(pid);
  }

  #mask(base: number): number[] {
    const out = [0, 0, 0, 0];
    for (let n = base + 1; n <= base + 0x20; n++) {
      const set = n === base + 0x20 ? this.#supports(n) : this.#profile.supportedPids.includes(n);
      if (!set) continue;
      const i = n - base - 1;
      out[i >> 3] = (out[i >> 3] ?? 0) | (0x80 >> (i & 7));
    }
    return out;
  }

  /** Synthetic but physically plausible vehicle state. */
  #value(pid: number): number[] {
    const t = (this.#opts.now() - this.#t0) / 1000;
    const n = (amp: number) => (this.#rand() - 0.5) * 2 * amp;
    const drive = this.#opts.scenario === "drive";
    const speed = drive ? Math.max(0, 55 + 35 * Math.sin(t / 25) + n(2)) : 0;
    const rpm = drive ? 900 + speed * 26 + n(40) : 800 + 25 * Math.sin(t * 0.7) + n(12);
    const u8 = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
    const u16 = (x: number) => {
      const v = Math.max(0, Math.min(65535, Math.round(x)));
      return [v >> 8, v & 0xff];
    };
    switch (pid) {
      case 0x04: return [u8(((drive ? 30 + speed / 3 : 22) + n(2)) * 2.55)];
      case 0x05: return [u8(40 + 70 + 18 * (1 - Math.exp(-t / 120)))];
      case 0x0c: return u16(rpm * 4);
      case 0x0d: return [u8(speed)];
      case 0x10: return u16((rpm / 250 + n(0.15)) * 100);
      case 0x11: return [u8(((drive ? 16 + speed / 6 : 15.3) + n(0.4)) * 2.55)];
      case 0x2f: return [u8((47.5 - (drive ? t / 600 : t / 6000) + n(0.8)) * 2.55)];
      case 0x42: return u16((14.2 + n(0.05)) * 1000);
      case 0x5e: return u16((drive ? 6 : 0.9) * 20);
      default: return [0, 0, 0, 0];
    }
  }

  /** Lay a payload out as the ELM327 prints it (headers on/off, single/multi-frame). */
  #frame(payload: number[]): string[] {
    if (!this.#isCan()) {
      // Legacy: DTC replies 3 codes per line; VIN 5 lines with sequence numbers.
      const lines: number[][] = [];
      if (payload[0] === 0x43 || payload[0] === 0x47) {
        const codes = payload.slice(1);
        if (codes.length === 0) lines.push([payload[0], 0, 0, 0, 0, 0, 0]);
        for (let i = 0; i < codes.length; i += 6) {
          const chunk = codes.slice(i, i + 6);
          while (chunk.length < 6) chunk.push(0);
          lines.push([payload[0], ...chunk]);
        }
      } else if (payload[0] === 0x49 && payload[1] === 0x02) {
        const chars = [0, 0, 0, ...payload.slice(3)];
        for (let s = 0; s < 5; s++) lines.push([0x49, 0x02, s + 1, ...chars.slice(s * 4, s * 4 + 4)]);
      } else {
        lines.push(payload);
      }
      return lines.map((l) => {
        if (!this.#headers) return this.#fmt(l);
        const framed = [0x48, 0x6b, 0x10, ...l];
        const sum = framed.reduce((a, x) => (a + x) & 0xff, 0);
        return this.#fmt([...framed, sum]);
      });
    }

    const id = this.#profile.protocol === "7" ? [0x18, 0xda, 0xf1, 0x10] : null;
    const head = () => (id ? this.#fmt(id) : "7E8");
    const sep = this.#spaces ? " " : "";
    if (payload.length <= 7) {
      if (!this.#headers) return [this.#fmt(payload)];
      return [head() + sep + this.#fmt([payload.length, ...payload])];
    }
    // ISO-TP multi-frame
    const out: string[] = [];
    const first = payload.slice(0, 6);
    const rest = payload.slice(6);
    if (!this.#headers) {
      out.push(payload.length.toString(16).toUpperCase().padStart(3, "0"));
      out.push("0:" + sep + this.#fmt(first));
      for (let i = 0, k = 1; i < rest.length; i += 7, k++) out.push((k & 0xf).toString(16).toUpperCase() + ":" + sep + this.#fmt(rest.slice(i, i + 7)));
      return out;
    }
    out.push(head() + sep + this.#fmt([0x10 | (payload.length >> 8), payload.length & 0xff, ...first]));
    for (let i = 0, k = 1; i < rest.length; i += 7, k++) out.push(head() + sep + this.#fmt([0x20 | (k & 0xf), ...rest.slice(i, i + 7)]));
    return out;
  }
}
