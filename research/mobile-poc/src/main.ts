import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Clipboard } from "@capacitor/clipboard";
import { App } from "@capacitor/app";
import { allResults, deviceInfo, line, onResult, persist, runCheck, RESULTS_FILE, SESSION_ID, type CheckResult } from "./log.ts";
import * as C from "./checks.ts";
import { checkNativeOrt, checkTransformersJs } from "./ai.ts";
import * as A from "./agent.ts";

C.installNetworkObservers();

const meta = document.getElementById("meta")!;
const info = deviceInfo();
meta.textContent = `session ${SESSION_ID} · ${info.platform} · cores ${info.hw_concurrency} · mem ${info.device_memory_gb ?? "?"} GB · COI ${info.cross_origin_isolated} · ${info.ua.replace(/^Mozilla\/5\.0 /, "").slice(0, 140)}`;

const chips = new Map<string, HTMLElement>();
const statusBar = document.getElementById("status")!;
onResult((r: CheckResult) => {
  let el = chips.get(r.id);
  if (!el) { el = document.createElement("span"); el.className = "chip"; statusBar.appendChild(el); chips.set(r.id, el); }
  const running = r.reason === "running" && r.duration_ms === 0;
  el.className = "chip " + (running ? "running" : r.status);
  el.textContent = `${r.id} ${running ? "…" : r.status}`;
});

type Btn = { id: string; label: string; run: () => Promise<unknown>; wide?: boolean };
const buttons: Btn[] = [
  { id: "02", label: "2 · Offline (no remote requests)", run: () => runCheck("02-offline", "offline launch / no network requests", C.checkOffline) },
  { id: "03", label: "3 · Shared TS core T-001", run: () => runCheck("03-core", "shared TS core computeDriveMinutes", C.checkCore) },
  { id: "04", label: "4 · GPS fix", run: () => runCheck("04-gps", "GPS getCurrentPosition + 10 s watch", C.checkGps) },
  { id: "05a", label: "5a · BLE scan 10 s", run: () => runCheck("05a-ble", "BLE scan (bluetooth-le)", C.checkBle) },
  { id: "05b", label: "5b · BT Classic bonded + discovery", run: () => runCheck("05b-bt-classic", "BT Classic bonded + discovery", C.checkBtClassic) },
  { id: "06", label: "6 · Cell signal snapshot", run: () => runCheck("06-cell", "CellSignal snapshot (Kotlin)", C.checkCell) },
  { id: "06l", label: "6 · Cell listen 30 s", run: () => runCheck("06-cell-listen", "CellSignal listener 30 s", C.checkCellListen) },
  { id: "07", label: "7 · Storage write/verify", run: () => runCheck("07-storage", "storage restart recovery (manual)", () => C.checkStorageRecovery(SESSION_ID)) },
  { id: "08n", label: "8 · Local notification (+5 s)", run: () => runCheck("08-notify", "local notification", C.checkNotifications) },
  { id: "08c", label: "8 · Clipboard copy", run: () => runCheck("08-clipboard", "clipboard write/read", C.checkClipboard) },
  { id: "08s", label: "8 · SMS smsto: handoff", run: () => runCheck("08-sms", "smsto: ACTION_SENDTO handoff (SmsHandoff)", A.checkSmsto) },
  { id: "09p", label: "9 · Parity V8 vs QuickJS", run: () => runCheck("09-parity", "same PSP bundle: WebView V8 vs QuickJS (Android)", A.checkAgentParity) },
  { id: "09s", label: "9 · Start TripAgentService", run: () => runCheck("09-agent-start", "TripAgentService FGS + QuickJS start", A.startAgent) },
  { id: "09r", label: "9 · Agent result", run: () => runCheck("09-agent", "TripAgentService screen-off result (R4b gate)", A.agentResult) },
  { id: "09x", label: "9 · Stop TripAgentService", run: () => runCheck("09-agent-stop", "TripAgentService stop", A.stopAgent) },
  { id: "09L", label: "9L · legacy WebView bg GPS start", run: () => runCheck("09L-bg-start", "A(iv) fallback: background-geolocation start", C.startBackground) },
  { id: "09Le", label: "9L · legacy WebView bg GPS stop", run: () => runCheck("09L-bg-stop", "A(iv) fallback: background-geolocation result", C.stopBackground) },
  { id: "10a", label: "10a · transformers.js e5-small", run: () => runCheck("10a-ai-wasm", "transformers.js e5-small q8 (WebView WASM)", checkTransformersJs) },
  { id: "10b", label: "10b · native ONNX Runtime", run: () => runCheck("10b-ai-native", "onnxruntime-android e5-small q8 (Kotlin)", checkNativeOrt) },
  { id: "10c", label: "10c · LLM llama.cpp (llamatik)", run: () => runCheck("10c-llm", "LlmRuntime llamatik GGUF (adb push)", A.checkLlm) },
  { id: "11", label: "11 · PMTiles Range bug", run: () => runCheck("11-pmtiles", "PMTiles FetchSource vs Blob FileSource", C.checkPmtiles) },
  { id: "all", label: "▶ Run all non-interactive (2,3,9p,4,5a,5b,6,8c,11,10a,10b,10c)", wide: true, run: runAll },
  { id: "share", label: "⇪ Share results.json", wide: true, run: shareResults },
  { id: "copy", label: "⧉ Copy results to clipboard", wide: true, run: copyResults },
];

let busy = false;
const box = document.getElementById("buttons")!;
for (const b of buttons) {
  const el = document.createElement("button");
  el.textContent = b.label;
  if (b.wide) el.className = "wide";
  el.onclick = async () => {
    if (busy && !["09Le", "09x", "09r", "share", "copy"].includes(b.id)) { line("busy — wait for the running check"); return; }
    busy = true; el.disabled = true;
    try { await b.run(); } catch (e) { line("button error: " + (e as Error).message); } finally { busy = false; el.disabled = false; }
  };
  box.appendChild(el);
}

async function runAll(): Promise<void> {
  for (const id of ["02", "03", "09p", "04", "05a", "05b", "06", "08c", "11", "10a", "10b", "10c"]) await buttons.find((b) => b.id === id)!.run();
  line(`run-all finished: ${allResults().filter((r) => r.status === "ok").length}/${allResults().length} ok`);
}

async function shareResults(): Promise<void> {
  await persist();
  if (!Capacitor.isNativePlatform()) { line(JSON.stringify(allResults()).slice(0, 4000)); return; }
  try {
    const { uri } = await Filesystem.getUri({ path: RESULTS_FILE, directory: Directory.External });
    await Share.share({ title: "Remiel PoC results", text: `Remiel PoC results ${SESSION_ID}`, files: [uri], dialogTitle: "Send results.json" });
    line("shared " + uri);
  } catch (e) {
    line("file share failed (" + (e as Error).message + "), sharing as text");
    await Share.share({ title: "Remiel PoC results", text: JSON.stringify({ device: deviceInfo(), results: allResults() }).slice(0, 90000) });
  }
}
async function copyResults(): Promise<void> {
  await Clipboard.write({ string: JSON.stringify({ device: deviceInfo(), results: allResults() }) });
  line("results copied to clipboard (" + allResults().length + " entries)");
}

App.addListener("appStateChange", (s) => line(`appStateChange isActive=${s.isActive} vis=${document.visibilityState}`)).catch(() => {});

// Auto-run on every launch: offline (2), shared core (3), storage restart recovery (7).
(async () => {
  line(`launch ${SESSION_ID} at ${location.href}`);
  await A.initAgentPanel(document.getElementById("agent")!);
  await runCheck("03-core", "shared TS core computeDriveMinutes", C.checkCore);
  await runCheck("07-storage", "storage restart recovery (auto on launch)", () => C.checkStorageRecovery(SESSION_ID));
  await runCheck("02-offline", "offline launch / no network requests", C.checkOffline);
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.getUri({ path: RESULTS_FILE, directory: Directory.External }).catch(() => ({ uri: "?" }));
    line("results file: " + uri);
  }
})();
