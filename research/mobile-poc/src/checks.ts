import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Geolocation } from "@capacitor/geolocation";
import { BleClient, type ScanResult } from "@capacitor-community/bluetooth-le";
import { BluetoothSerial } from "@e-is/capacitor-bluetooth-serial";
import { LocalNotifications } from "@capacitor/local-notifications";
import { AppLauncher } from "@capacitor/app-launcher";
import { Clipboard } from "@capacitor/clipboard";
import { registerPlugin } from "@capacitor/core";
import type { BackgroundGeolocationPlugin } from "@capacitor-community/background-geolocation";
import { FetchSource, FileSource, PMTiles } from "pmtiles";
import { computeDriveMinutes } from "@safetrip/core";
import { CheckError, line, sleep, withTimeout, RESULTS_DIR } from "./log.ts";
import { BtClassic, CellSignal, type CellSnapshot } from "./native.ts";

type Out = { status?: "ok" | "partial" | "error" | "skipped"; reason?: string; data?: unknown };
const isNative = Capacitor.isNativePlatform();
const needNative = () => { if (!isNative) throw new CheckError("skipped", "native platform required (running in browser)"); };

// ---------------------------------------------------------------- 2. offline
const resourceLog: Array<{ name: string; initiator: string; t: number }> = [];
const cspViolations: Array<{ uri: string; directive: string }> = [];
export function installNetworkObservers(): void {
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) resourceLog.push({ name: e.name, initiator: (e as PerformanceResourceTiming).initiatorType, t: Math.round(e.startTime) }); })
      .observe({ type: "resource", buffered: true });
  } catch (e) { console.warn(e); }
  document.addEventListener("securitypolicyviolation", (e) => cspViolations.push({ uri: e.blockedURI, directive: e.violatedDirective }));
}
export async function checkOffline(): Promise<Out> {
  // A deliberately blocked probe proves the CSP connect-src guard is active (it never reaches the network).
  let probe = "not-run";
  try { await withTimeout(fetch("https://example.invalid/remiel-offline-probe", { mode: "no-cors" }), 4000, "probe"); probe = "UNEXPECTED: request went out"; }
  catch (e) { probe = "blocked/failed as expected: " + (e as Error).message; }
  await sleep(300);
  const origin = location.origin;
  const remote = resourceLog.filter((r) => { try { return new URL(r.name).origin !== origin && !r.name.startsWith("data:") && !r.name.startsWith("blob:"); } catch { return false; } })
    .filter((r) => !r.name.includes("example.invalid"));
  const data = { origin, navigator_onLine: navigator.onLine, resources_loaded: resourceLog.length, remote_resources: remote, csp_violations: cspViolations, probe, sample: resourceLog.slice(0, 12).map((r) => r.name.replace(origin, "")) };
  if (remote.length) return { status: "error", reason: `${remote.length} non-local resource(s) loaded`, data };
  return { status: "ok", reason: `all ${resourceLog.length} resources from ${origin}`, data };
}

// ---------------------------------------------------------------- 3. shared core
export async function checkCore(): Promise<Out> {
  const edges = [{ id: "A-B", length_km: 60, surface: "asphalt" as const }, { id: "B-C", length_km: 30, surface: "dirt" as const }];
  const t0 = performance.now();
  const minutes = computeDriveMinutes(edges);
  const us = Math.round((performance.now() - t0) * 1000);
  const data = { trip_id: "T-001", edges, drive_minutes: minutes, expected: 120, call_us: us, source: "@safetrip/core -> research/r4-shared-core-poc/packages/core/src/index.ts (npm file: link, no copy)" };
  if (minutes !== 120) throw new CheckError("error", `expected 120, got ${minutes}`, data);
  return { reason: "T-001 = 120 min", data };
}

// ---------------------------------------------------------------- 4. GPS
export async function checkGps(): Promise<Out> {
  let perm = await Geolocation.checkPermissions().catch((e) => ({ location: "error:" + e.message, coarseLocation: "?" }));
  if (isNative && perm.location !== "granted") perm = await Geolocation.requestPermissions({ permissions: ["location", "coarseLocation"] });
  if (perm.location === "denied" && perm.coarseLocation === "denied") throw new CheckError("error", "location permission denied", { perm });
  const fix = async (label: string) => {
    const t0 = performance.now();
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 60000, maximumAge: 0 });
    return { label, ms: Math.round(performance.now() - t0), lat: p.coords.latitude, lon: p.coords.longitude, accuracy_m: p.coords.accuracy, altitude: p.coords.altitude, alt_acc: p.coords.altitudeAccuracy ?? null, speed: p.coords.speed, heading: p.coords.heading, fix_age_ms: Date.now() - p.timestamp };
  };
  const first = await fix("cold-ish (first call)");
  const second = await fix("warm (second call)");
  // 10 s watch: how many fixes and how accuracy evolves
  const watch: Array<{ t: number; acc: number }> = [];
  const t0 = Date.now();
  const id = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }, (p) => { if (p) watch.push({ t: Date.now() - t0, acc: Math.round(p.coords.accuracy) }); });
  await sleep(10000);
  await Geolocation.clearWatch({ id });
  return { reason: `fix in ${first.ms} ms, ±${Math.round(first.accuracy_m)} m`, data: { permissions: perm, first, second, watch_10s: { fixes: watch.length, samples: watch.slice(0, 15) }, provider_note: "@capacitor/geolocation 8.x -> io.ionic.libs:iongeolocation-android -> play-services-location (FusedLocationProvider)" } };
}

// ---------------------------------------------------------------- 5a. BLE
export async function checkBle(): Promise<Out> {
  needNative();
  await BleClient.initialize({ androidNeverForLocation: false });
  const enabled = await BleClient.isEnabled();
  if (!enabled) throw new CheckError("error", "Bluetooth is off", { enabled });
  const found = new Map<string, { id: string; name: string | null; rssi: number | null; uuids: string[]; seen: number }>();
  const t0 = performance.now();
  await BleClient.requestLEScan({ allowDuplicates: false }, (r: ScanResult) => {
    const prev = found.get(r.device.deviceId);
    found.set(r.device.deviceId, { id: r.device.deviceId, name: r.device.name ?? r.localName ?? null, rssi: r.rssi ?? null, uuids: r.uuids ?? [], seen: (prev?.seen ?? 0) + 1 });
  });
  await sleep(10000);
  await BleClient.stopLEScan();
  const devices = [...found.values()].sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));
  const elm = devices.filter((d) => /obd|elm|v-?link|vgate|icar|veepeak/i.test(d.name ?? ""));
  return { status: devices.length ? "ok" : "partial", reason: `${devices.length} BLE devices in 10 s (${devices.filter((d) => d.name).length} named, ELM-like: ${elm.length})`, data: { scan_ms: Math.round(performance.now() - t0), devices: devices.slice(0, 40), elm_candidates: elm } };
}

// ---------------------------------------------------------------- 5b. BT Classic
export async function checkBtClassic(): Promise<Out> {
  needNative();
  const enabled = await BluetoothSerial.isEnabled().catch((e) => ({ enabled: false, error: e.message }));
  const bonded = await BtClassic.listBonded().catch((e) => ({ error: e.message }));
  let discovered: unknown = null;
  try { discovered = await withTimeout(BluetoothSerial.scan(), 20000, "BluetoothSerial.scan"); }
  catch (e) { discovered = { error: (e as Error).message }; }
  const bondedDevices = (bonded as { devices?: Array<{ name: string | null }> }).devices ?? [];
  const elm = bondedDevices.filter((d) => /obd|elm|v-?link|vgate|icar|veepeak/i.test(d.name ?? ""));
  const ok = !("error" in (bonded as object));
  return { status: ok ? "ok" : "error", reason: ok ? `${bondedDevices.length} bonded (ELM-like: ${elm.length}); discovery via @e-is/capacitor-bluetooth-serial.scan()` : String((bonded as { error: string }).error), data: { enabled, bonded, discovered_5s: discovered, elm_candidates: elm } };
}

// ---------------------------------------------------------------- 6. Cell signal
const NULLABLE_LTE = ["rsrp", "rsrq", "rssnr", "rssi", "cqi", "ta"]; const NULLABLE_NR = ["ss_rsrp", "ss_rsrq", "ss_sinr", "csi_rsrp", "csi_rsrq", "csi_sinr"];
function summarizeSnapshot(s: CellSnapshot) {
  const serving = s.cells.filter((c) => c.registered !== false);
  const nulls = serving.flatMap((c) => c.null_fields.map((f) => `${c.type}.${c.source}.${f}`));
  return { network_type: s.network_type, data_state: s.data_state, validated: s.connectivity?.validated, internet: s.connectivity?.internet, cells_total: s.cells.length, serving: serving.length, null_fields: [...new Set(nulls)], checked_fields: { lte: NULLABLE_LTE, nr: NULLABLE_NR } };
}
export async function checkCell(): Promise<Out> {
  needNative();
  const perm = await CellSignal.requestPermissions();
  const snap = await CellSignal.getSnapshot();
  const sum = summarizeSnapshot(snap);
  const status = snap.cells.length && !snap.errors.length ? "ok" : snap.cells.length ? "partial" : "partial";
  return { status, reason: `${snap.network_type}/${snap.data_state}, validated=${snap.connectivity?.validated}, cells=${snap.cells.length}, null=${sum.null_fields.length}`, data: { permissions: perm, summary: sum, snapshot: snap } };
}
export async function checkCellListen(): Promise<Out> {
  needNative();
  await CellSignal.requestPermissions();
  const events: Array<{ t: number; trigger: string; type: string; dbm: number | null; rsrp: number | null | undefined }> = [];
  const t0 = Date.now();
  const h = await CellSignal.addListener("signal", (s) => { const c = s.cells.find((x) => x.registered) ?? s.cells[0]; events.push({ t: Date.now() - t0, trigger: s.trigger, type: c?.type ?? "none", dbm: c?.dbm ?? null, rsrp: c?.rsrp }); });
  const mode = await CellSignal.startListening();
  line("listening for signal updates 30 s… (walk around / toggle airplane mode to provoke changes)");
  await sleep(30000);
  await CellSignal.stopListening(); await h.remove();
  return { status: events.length ? "ok" : "partial", reason: `${events.length} updates in 30 s via ${mode.mode}`, data: { mode, events: events.slice(0, 60) } };
}

// ---------------------------------------------------------------- 7. storage + restart recovery
const IDB = "remiel-poc", STORE = "events", PREF_KEY = "poc.boot", JSONL = `${RESULTS_DIR}/events.jsonl`;
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => { const r = indexedDB.open(IDB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "seq" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function idbAll(): Promise<Array<{ seq: number; token: string; session: string; ts: string }>> {
  const db = await idb();
  return new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
async function idbPut(v: object): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => { const tx = db.transaction(STORE, "readwrite"); tx.objectStore(STORE).put(v); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
export async function checkStorageRecovery(session: string): Promise<Out> {
  // READ what previous launches left behind
  const prefRaw = (await Preferences.get({ key: PREF_KEY })).value;
  const pref = prefRaw ? JSON.parse(prefRaw) as { seq: number; token: string; session: string; ts: string } : null;
  let jsonlLines: string[] = [];
  try {
    const f = await Filesystem.readFile({ path: JSONL, directory: Directory.Data, encoding: Encoding.UTF8 });
    jsonlLines = String(f.data).split("\n").filter(Boolean);
  } catch { /* first launch */ }
  const lastJsonl = jsonlLines.length ? JSON.parse(jsonlLines[jsonlLines.length - 1]) : null;
  const idbRows = await idbAll().catch((e) => { throw new CheckError("error", "IndexedDB failed: " + e); });
  const lastIdb = idbRows.sort((a, b) => a.seq - b.seq).at(-1) ?? null;
  const consistent = !!pref && !!lastJsonl && !!lastIdb && pref.token === lastJsonl.token && pref.token === lastIdb.token;
  // WRITE a new boot record into all three stores
  const seq = (pref?.seq ?? 0) + 1;
  const rec = { seq, token: Math.random().toString(36).slice(2, 10), session, ts: new Date().toISOString() };
  await Preferences.set({ key: PREF_KEY, value: JSON.stringify(rec) });
  await Filesystem.appendFile({ path: JSONL, directory: Directory.Data, data: JSON.stringify(rec) + "\n", encoding: Encoding.UTF8 })
    .catch(async () => Filesystem.writeFile({ path: JSONL, directory: Directory.Data, data: JSON.stringify(rec) + "\n", encoding: Encoding.UTF8, recursive: true }));
  await idbPut(rec);
  const data = { previous: { preferences: pref, filesystem_jsonl: { lines: jsonlLines.length, last: lastJsonl }, indexeddb: { rows: idbRows.length, last: lastIdb } }, written_now: rec, persisted_storage: await navigator.storage?.persisted?.().catch(() => null) };
  if (!pref && !lastJsonl && !lastIdb) return { status: "partial", reason: "first launch: records written; kill the app (swipe from recents / adb shell am force-stop) and reopen", data };
  if (!consistent) return { status: "error", reason: "stores disagree after restart (one of Preferences/JSONL/IndexedDB lost data)", data };
  return { status: "ok", reason: `launch #${seq}: all 3 stores survived (prev session ${pref!.session.slice(0, 19)})`, data };
}

// ---------------------------------------------------------------- 8. notifications / SMS / clipboard
export async function checkNotifications(): Promise<Out> {
  needNative();
  let perm = await LocalNotifications.checkPermissions();
  if (perm.display !== "granted") perm = await LocalNotifications.requestPermissions();
  if (perm.display !== "granted") throw new CheckError("error", "POST_NOTIFICATIONS denied", { perm });
  await LocalNotifications.createChannel({ id: "poc-alerts", name: "PoC alerts", importance: 5, vibration: true, visibility: 1 });
  const exact = await LocalNotifications.checkExactNotificationSetting?.().catch(() => null);
  let received: unknown = null;
  const h = await LocalNotifications.addListener("localNotificationReceived", (n) => { received = { id: n.id, title: n.title, at: new Date().toISOString() }; });
  const at = new Date(Date.now() + 5000);
  await LocalNotifications.schedule({ notifications: [{ id: 4201, title: "Remiel PoC", body: "Тест: локальное уведомление без сети (5 s)", channelId: "poc-alerts", schedule: { at, allowWhileIdle: true } }] });
  const pending = await LocalNotifications.getPending();
  for (let i = 0; i < 24 && !received; i++) await sleep(500);
  await h.remove();
  return { status: received ? "ok" : "partial", reason: received ? "scheduled + delivered in foreground" : "scheduled; delivery event not seen in 12 s (check the shade)", data: { perm, exact_alarm_setting: exact, scheduled_for: at.toISOString(), pending: pending.notifications.length, received } };
}
export async function checkClipboard(): Promise<Out> {
  const text = `SOS Remiel PoC ${new Date().toISOString()} 43.65,51.20`;
  await Clipboard.write({ string: text });
  const back = await Clipboard.read();
  if (back.value !== text) throw new CheckError("error", "clipboard read-back mismatch", { wrote: text, read: back });
  return { reason: "write+read ok", data: { text, type: back.type } };
}
export async function checkSms(): Promise<Out> {
  const body = "SOS: Remiel PoC test. 43.6500,51.2000 ±15m. Не отправляйте это сообщение.";
  const url = "sms:?body=" + encodeURIComponent(body);
  const can = await AppLauncher.canOpenUrl({ url: "sms:" }).catch((e) => ({ value: "error:" + e.message }));
  const r = await AppLauncher.openUrl({ url }).catch((e) => ({ completed: false, error: e.message }));
  return { status: (r as { completed: boolean }).completed ? "ok" : "error", reason: "SMS app should open with pre-filled body (user must press Send)", data: { url, canOpenUrl: can, openUrl: r } };
}

// ---------------------------------------------------------------- 9. background location
const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>("BackgroundGeolocation");
const BG = `${RESULTS_DIR}/bg-fixes.jsonl`;
let bgWatcher: string | null = null;
let bgFixes: Array<{ ts: number; fix_ts: number; lat: number; lon: number; acc: number; vis: string }> = [];
let beats: Array<{ ts: number; vis: string }> = [];
let beatTimer: number | null = null;
let visLog: Array<{ ts: number; vis: string }> = [];
const onVis = () => visLog.push({ ts: Date.now(), vis: document.visibilityState });
export async function startBackground(): Promise<Out> {
  needNative();
  if (bgWatcher) return { status: "partial", reason: "already running" };
  bgFixes = []; beats = []; visLog = [{ ts: Date.now(), vis: document.visibilityState }];
  document.addEventListener("visibilitychange", onVis);
  const n = await LocalNotifications.requestPermissions().catch(() => null); // FGS notification needs POST_NOTIFICATIONS on 13+
  bgWatcher = await BackgroundGeolocation.addWatcher({ backgroundTitle: "Remiel PoC", backgroundMessage: "Логирую GPS в фоне (PoC)", requestPermissions: true, stale: false, distanceFilter: 0 }, (loc, err) => {
    if (err) { line("bg error " + err.code + " " + err.message); if (err.code === "NOT_AUTHORIZED") void BackgroundGeolocation.openSettings(); return; }
    if (!loc) return;
    const rec = { ts: Date.now(), fix_ts: loc.time ?? 0, lat: loc.latitude, lon: loc.longitude, acc: Math.round(loc.accuracy), vis: document.visibilityState };
    bgFixes.push(rec);
    void Filesystem.appendFile({ path: BG, directory: Directory.Data, data: JSON.stringify(rec) + "\n", encoding: Encoding.UTF8 }).catch(() => Filesystem.writeFile({ path: BG, directory: Directory.Data, data: JSON.stringify(rec) + "\n", encoding: Encoding.UTF8, recursive: true }));
  });
  beatTimer = window.setInterval(() => beats.push({ ts: Date.now(), vis: document.visibilityState }), 5000);
  return { status: "ok", reason: "watcher started: lock the screen for 3-5 min, then unlock and press 'Stop background'", data: { watcher: bgWatcher, notif_perm: n } };
}
function maxGap(ts: number[]): number { let g = 0; for (let i = 1; i < ts.length; i++) g = Math.max(g, ts[i] - ts[i - 1]); return g; }
export async function stopBackground(): Promise<Out> {
  needNative();
  if (!bgWatcher) throw new CheckError("skipped", "background watcher not running");
  await BackgroundGeolocation.removeWatcher({ id: bgWatcher });
  bgWatcher = null;
  if (beatTimer) clearInterval(beatTimer);
  document.removeEventListener("visibilitychange", onVis);
  const hidden = bgFixes.filter((f) => f.vis === "hidden");
  const hiddenBeats = beats.filter((b) => b.vis === "hidden");
  // fix timestamps (native) vs JS delivery timestamps: large delivery gaps with dense fix_ts = JS was frozen and got a burst later
  const data = {
    fixes_total: bgFixes.length, fixes_while_hidden: hidden.length,
    max_gap_fix_delivery_ms: maxGap(bgFixes.map((f) => f.ts)), max_gap_fix_time_ms: maxGap(bgFixes.map((f) => f.fix_ts)),
    heartbeats_total: beats.length, heartbeats_while_hidden: hiddenBeats.length, heartbeat_max_gap_ms: maxGap(beats.map((b) => b.ts)),
    visibility_changes: visLog, first_fixes: bgFixes.slice(0, 5), hidden_sample: hidden.slice(0, 10),
  };
  const status = hidden.length > 0 ? "ok" : "partial";
  return { status, reason: `${bgFixes.length} fixes (${hidden.length} while hidden); JS heartbeat max gap ${Math.round(data.heartbeat_max_gap_ms / 1000)} s`, data };
}

// ---------------------------------------------------------------- 11. PMTiles range bug
export async function checkPmtiles(): Promise<Out> {
  const url = new URL("./tiles/range-test.pmtiles", location.href).href;
  const expected = await (await fetch("./tiles/range-test.expected.json")).json() as { total_bytes: number; data_offset: number; probe: Array<{ z: number; x: number; y: number; byte_offset: number; length: number; sum: number; prefix: string }> };
  const verify = (buf: ArrayBuffer | undefined, p: (typeof expected.probe)[number]) => {
    if (!buf) return { ok: false, why: "no data" };
    const u = new Uint8Array(buf); let s = 0; for (const b of u) s = (s + b) >>> 0;
    const prefix = new TextDecoder().decode(u.slice(0, p.prefix.length));
    return { ok: u.length === p.length && s === p.sum && prefix === p.prefix, len: u.length, prefix };
  };
  // (0) raw Range request against the Capacitor local server
  const p0 = expected.probe[2];
  const raw = await fetch(url, { headers: { Range: `bytes=${p0.byte_offset}-${p0.byte_offset + p0.length - 1}` } });
  const rawBuf = await raw.arrayBuffer();
  const rawInfo = { status: raw.status, content_range: raw.headers.get("Content-Range"), content_length: raw.headers.get("Content-Length"), body_len: rawBuf.byteLength, body_prefix: new TextDecoder().decode(new Uint8Array(rawBuf).slice(0, 16)).replace(/[^\x20-\x7e]/g, "."), expected_prefix: p0.prefix };
  const rawOk = rawInfo.body_prefix.startsWith(p0.prefix.slice(0, 14));
  // (1) FetchSource (HTTP Range)
  const viaFetch: unknown[] = [];
  try { const pm = new PMTiles(new FetchSource(url)); for (const p of expected.probe) { const t = await pm.getZxy(p.z, p.x, p.y); viaFetch.push({ zxy: `${p.z}/${p.x}/${p.y}`, ...verify(t?.data, p) }); } }
  catch (e) { viaFetch.push({ error: (e as Error).message }); }
  // (2) workaround: one full GET -> Blob -> FileSource (Blob.slice, no Range)
  const t0 = performance.now();
  const blob = await (await fetch(url)).blob();
  const viaBlob: unknown[] = [];
  try { const pm = new PMTiles(new FileSource(new File([blob], "range-test.pmtiles"))); for (const p of expected.probe) { const t = await pm.getZxy(p.z, p.x, p.y); viaBlob.push({ zxy: `${p.z}/${p.x}/${p.y}`, ...verify(t?.data, p) }); } }
  catch (e) { viaBlob.push({ error: (e as Error).message }); }
  const blobOk = viaBlob.every((r) => (r as { ok?: boolean }).ok);
  const fetchOk = viaFetch.every((r) => (r as { ok?: boolean }).ok);
  return {
    status: blobOk ? "ok" : "error",
    reason: `raw Range ${rawOk ? "correct" : "WRONG BYTES"} (HTTP ${raw.status}); FetchSource ${fetchOk ? "ok" : "BROKEN"}; Blob+FileSource ${blobOk ? "ok" : "BROKEN"}`,
    data: { file_bytes: expected.total_bytes, blob_bytes: blob.size, blob_load_ms: Math.round(performance.now() - t0), raw_range: rawInfo, fetch_source: viaFetch, blob_file_source: viaBlob },
  };
}
