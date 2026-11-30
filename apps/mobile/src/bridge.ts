// Native plugins (contracts/mobile-bridge.ts) with honest web fallbacks: absent hardware yields null,
// never invented readings.
import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import type { MobileBridgePlugins } from "@remiel/contracts/mobile-bridge";
import type { AgentState } from "@remiel/contracts/psp-agent";
import { AndroidNetworkProvider } from "@remiel/predict/network";
import type { NetworkSample, VehicleReading } from "./domain/telemetry.ts";
import { createSimulatorCheckIn } from "./domain/psp-provider.ts";
import type { SimulatorTransport } from "./domain/psp-provider.ts";
import { createAgentCheckIn } from "./domain/agent-checkin.ts";
import type { CheckInProvider } from "./domain/check-in.ts";
import { createNativeAi } from "./domain/native-ai.ts";
import { webKeyStore } from "./domain/online.ts";
import type { KeyStorePort } from "./domain/online.ts";
import type { NativeAi } from "./domain/native-ai.ts";
import { startWebviewAgent } from "./domain/webview-agent.ts";

const SmsHandoff = registerPlugin<MobileBridgePlugins["SmsHandoff"]>("SmsHandoff");
const CellSignal = registerPlugin<MobileBridgePlugins["CellSignal"]>("CellSignal");
const TripAgent = registerPlugin<MobileBridgePlugins["TripAgent"]>("TripAgent");
const Permissions = registerPlugin<MobileBridgePlugins["MobilePermissions"]>("MobilePermissions");

const ObdTransport = registerPlugin<MobileBridgePlugins["ObdTransport"]>("ObdTransport");

export type ObdPermission = "bluetoothConnect" | "bluetoothScan";

export interface ObdPort {
  plugin: MobileBridgePlugins["ObdTransport"];
  /** false when the user refuses; called only after a user action. */
  permit(permission: ObdPermission): Promise<boolean>;
}

/** APK only: the read-only ELM327 byte bridge. The native side re-checks every command. */
export function obdPort(): ObdPort | undefined {
  if (!native("ObdTransport")) return undefined;
  return {
    plugin: ObdTransport,
    async permit(permission) {
      if (!native("MobilePermissions")) return true;
      return (await Permissions.request({ permission }))[permission] === "granted";
    },
  };
}

const Embedder = registerPlugin<MobileBridgePlugins["Embedder"]>("Embedder");
const LlmRuntime = registerPlugin<MobileBridgePlugins["LlmRuntime"]>("LlmRuntime");

/** CellSignal methods for the signal log (apps/mobile/android, SignalLog.kt). */
export interface SignalPort {
  coverageReading(): Promise<{ reading: { networkType: string; signalLevel: number | null; operator: string | null } | null }>;
  setSignalLog(options: { enabled: boolean }): Promise<void>;
  readSignalLog(): Promise<{ lines: string }>;
  clearSignalLog(): Promise<void>;
  /** Asks for location, which the cell list needs; false when refused. */
  permit(): Promise<boolean>;
}

/** APK only. */
export function signalPort(): SignalPort | undefined {
  if (!native("CellSignal")) return undefined;
  const plugin = CellSignal as unknown as Omit<SignalPort, "permit">;
  return {
    coverageReading: () => plugin.coverageReading(),
    setSignalLog: options => plugin.setSignalLog(options),
    readSignalLog: () => plugin.readSignalLog(),
    clearSignalLog: () => plugin.clearSignalLog(),
    async permit() {
      if (!native("MobilePermissions")) return true;
      return (await Permissions.request({ permission: "location" })).location === "granted";
    },
  };
}

const SecretStore = registerPlugin<{
  get(options: { name: string }): Promise<{ value: string | null }>;
  set(options: { name: string; value: string }): Promise<void>;
  remove(options: { name: string }): Promise<void>;
}>("SecretStore");
const ONLINE_KEY = "anthropic.key";

/** The traveller's API key: Android Keystore in the app, plain web storage in a browser build. */
export function onlineKeyStore(): KeyStorePort {
  if (!native("SecretStore")) return webKeyStore;
  return {
    protected: true,
    read: () => SecretStore.get({ name: ONLINE_KEY }).then(result => result.value),
    save: value => SecretStore.set({ name: ONLINE_KEY, value }),
    remove: () => SecretStore.remove({ name: ONLINE_KEY }),
  };
}

const RUNTIME_KEY = "remiel.psp.runtime";
export type AgentRuntimeName = "quickjs" | "webview";

export interface AgentRuntimeChoice {
  get(): AgentRuntimeName;
  set(value: AgentRuntimeName): void;
}

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept for this launch only.
  }
}

/** APK only: which engine runs the trip agent for the next registration (ADR-012). */
export function agentRuntimeChoice(): AgentRuntimeChoice | undefined {
  if (!native("TripAgent")) return undefined;
  let value: AgentRuntimeName = stored(RUNTIME_KEY) === "webview" ? "webview" : "quickjs";
  return {
    get: () => value,
    set(next) {
      value = next;
      store(RUNTIME_KEY, next);
    },
  };
}

/** APK only. Answers the service when a trip was started with the WebView runtime. */
export function startAgentFallback() {
  if (native("TripAgent")) startWebviewAgent(TripAgent as never);
}

/** APK only: optional models, off by default. */
export function nativeAi(): NativeAi | undefined {
  if (!native("Embedder") || !native("LlmRuntime")) return undefined;
  return createNativeAi({ Embedder, LlmRuntime }, {
    read: () => stored("remiel.ai"), write: value => store("remiel.ai", value),
  });
}

function native(plugin: string): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(plugin);
}

/** Opens the SMS composer with an empty recipient. The user presses Send. */
export async function composeSms(body: string): Promise<boolean> {
  if (native("SmsHandoff")) return (await SmsHandoff.compose({ to: "", body })).launched;
  // A browser cannot tell whether an SMS handler opened; the text stays on screen to copy.
  return false;
}

export async function readSignal(): Promise<NetworkSample | null> {
  if (native("CellSignal")) {
    if (native("MobilePermissions")) {
      // A refusal still allows the validated/transport part of the snapshot.
      await Permissions.request({ permission: "location" }).catch(() => undefined);
    }
    return new AndroidNetworkProvider(CellSignal).getSample();
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      t: Date.now(), rat: null, rsrp: null, rsrq: null, sinr: null, rssi: null, level: null,
      validated: false, transport: "none",
    };
  }
  return null;
}

/** Latest read-only OBD summary held by the native trip service, if a trip is running. */
export async function readVehicle(): Promise<VehicleReading | null> {
  if (!native("TripAgent")) return null;
  const snapshot = await TripAgent.getState();
  const obd = (snapshot.state as unknown as Partial<AgentState> | null)?.obd;
  if (!snapshot.running || !obd) return null;
  return { fuelPercent: obd.fuel_pct ?? null, fullRangeKm: null, coolantC: obd.coolant_c ?? null };
}

/** Native HTTP on Android (the simulator sends no CORS headers); fetch elsewhere. */
export const simulatorTransport: SimulatorTransport = async request => {
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({
      method: request.method, url: request.url, headers: request.headers, data: request.body,
      connectTimeout: 8_000, readTimeout: 8_000,
    });
    return { status: response.status, body: response.data };
  }
  const response = await fetch(request.url, {
    method: request.method, headers: request.headers,
    body: request.body ? JSON.stringify(request.body) : undefined,
    signal: AbortSignal.timeout(8_000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

/** The APK uses the native trip service (background pings, offline outbox); a browser talks HTTP itself. */
export function createCheckIn(origin: string, runtime?: AgentRuntimeChoice): CheckInProvider {
  if (!native("TripAgent")) return createSimulatorCheckIn({ origin, transport: simulatorTransport });
  return createAgentCheckIn({
    agent: TripAgent, origin, transport: simulatorTransport,
    runtime: () => runtime?.get() ?? "quickjs",
    // App.tsx keeps the document language equal to the selected app language.
    language: () => document.documentElement.lang,
    memory: {
      read: () => Number(window.localStorage.getItem("remiel.psp.requested")) || null,
      write: value => window.localStorage.setItem("remiel.psp.requested", String(value)),
    },
    prepare: async () => {
      if (!native("MobilePermissions")) return;
      await Permissions.request({ permission: "location" });
      // A refused notification permission does not block the trip service.
      await Permissions.request({ permission: "notifications" }).catch(() => undefined);
    },
  });
}
