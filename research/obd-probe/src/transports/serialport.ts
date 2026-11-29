/**
 * Laptop-only transport: a serial port via the `serialport` npm package.
 * A Bluetooth Classic (SPP) ELM327 paired in Windows appears as an outgoing
 * COM port; USB ELM327 cables appear as CH340/FTDI/PL2303 COM ports.
 *
 * `serialport` is imported lazily so `--simulate` works without the native module.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ObdTransport } from "../elm327/transport.ts";

const execFileP = promisify(execFile);

export interface PortInfo {
  path: string;
  manufacturer?: string;
  friendlyName?: string;
  pnpId?: string;
  vendorId?: string;
  productId?: string;
  /** "bt-spp-outgoing" = use this one; "bt-spp-incoming" = not for us. */
  kind: "bt-spp-outgoing" | "bt-spp-incoming" | "usb-serial" | "other";
  /** Remote Bluetooth address from the PnP id (outgoing SPP ports only). */
  btAddress?: string;
  /** Paired device name from the Windows registry, when readable. */
  btName?: string;
}

const SPP_UUID = "00001101-0000-1000-8000-00805F9B34FB";

async function loadSerialPort(): Promise<typeof import("serialport")> {
  try {
    return await import("serialport");
  } catch (e) {
    throw new Error(
      "The 'serialport' package is not installed or has no prebuilt binary for this platform. " +
        "Run `npm install` in research/obd-probe (needs Node 24, win32-x64 prebuild is bundled). " +
        `Original error: ${(e as Error).message}`,
    );
  }
}

/** Windows: paired Bluetooth device names by MAC (lower-case, no separators). */
async function windowsBtNames(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (process.platform !== "win32") return out;
  try {
    const { stdout } = await execFileP(
      "reg",
      ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Services\\BTHPORT\\Parameters\\Devices", "/s", "/v", "Name"],
      { windowsHide: true, timeout: 5000 },
    );
    let mac: string | null = null;
    for (const line of stdout.split(/\r?\n/)) {
      const key = /\\Devices\\([0-9a-fA-F]{12})\s*$/.exec(line);
      if (key) {
        mac = key[1].toLowerCase();
        continue;
      }
      const val = /^\s+Name\s+REG_BINARY\s+([0-9A-Fa-f]+)\s*$/.exec(line);
      if (val && mac) {
        const bytes = Buffer.from(val[1], "hex");
        const end = bytes.indexOf(0);
        out.set(mac, bytes.subarray(0, end >= 0 ? end : bytes.length).toString("utf8"));
        mac = null;
      }
    }
  } catch {
    // registry not readable: names stay unknown
  }
  return out;
}

export async function listSerialPorts(): Promise<PortInfo[]> {
  const { SerialPort } = await loadSerialPort();
  const ports = await SerialPort.list();
  const names = await windowsBtNames();
  return ports.map((p) => {
    const pnp = (p.pnpId ?? "").toUpperCase();
    const info: PortInfo = {
      path: p.path,
      manufacturer: p.manufacturer,
      friendlyName: (p as { friendlyName?: string }).friendlyName,
      pnpId: p.pnpId,
      vendorId: p.vendorId,
      productId: p.productId,
      kind: "other",
    };
    if (pnp.includes(SPP_UUID) || pnp.startsWith("BTHENUM")) {
      // ...\7&437B907&0&880E85FBF72F_C00000000  -> remote MAC; all zeros = incoming port
      const m = /&([0-9A-F]{12})_[0-9A-F]+$/.exec(pnp);
      const mac = m?.[1] ?? "000000000000";
      if (mac === "000000000000") info.kind = "bt-spp-incoming";
      else {
        info.kind = "bt-spp-outgoing";
        info.btAddress = mac.match(/../g)!.join(":");
        info.btName = names.get(mac.toLowerCase());
      }
    } else if (p.vendorId || /USB|FTDI|CH340|PL2303|CP210/i.test(`${pnp} ${p.manufacturer ?? ""}`)) {
      info.kind = "usb-serial";
    }
    return info;
  });
}

export async function openSerialTransport(path: string, baudRate: number): Promise<ObdTransport> {
  const { SerialPort } = await loadSerialPort();
  const port = new SerialPort({ path, baudRate, dataBits: 8, stopBits: 1, parity: "none", autoOpen: false });
  await new Promise<void>((resolve, reject) => port.open((err) => (err ? reject(err) : resolve())));
  const subs = new Set<(b: Uint8Array) => void>();
  port.on("data", (chunk: Buffer) => {
    const bytes = new Uint8Array(chunk);
    for (const cb of subs) cb(bytes);
  });
  let closed = false;
  return {
    description: `${path} @ ${baudRate}`,
    write: (bytes) =>
      new Promise<void>((resolve, reject) => {
        port.write(Buffer.from(bytes), (err) => {
          if (err) return reject(err);
          port.drain((e2) => (e2 ? reject(e2) : resolve()));
        });
      }),
    onData: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    close: () =>
      new Promise<void>((resolve) => {
        if (closed || !port.isOpen) return resolve();
        closed = true;
        port.close(() => resolve());
      }),
  };
}
