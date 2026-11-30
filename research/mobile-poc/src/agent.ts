// Check 9 (R4b gate): TripAgentService + QuickJS; 10c LlmRuntime (llamatik); 8 SMS via smsto: (SmsHandoff).
import { Capacitor } from "@capacitor/core";
import { CheckError, line } from "./log.ts";
import { LlmRuntime, SmsHandoff, TripAgent, type AgentStatus } from "./native.ts";

type Out = { status?: "ok" | "partial" | "error" | "skipped"; reason?: string; data?: unknown };
const isNative = () => Capacitor.isNativePlatform();
const needNative = () => { if (!isNative()) throw new CheckError("skipped", "native platform required (running in browser)"); };
const EXPECTED = "d4c7862e495fc61c"; // research/r4b-quickjs-parity: Node V8 == QuickJS
type Core = { simulate(n: number): string; reach(n: number, m: number, seed: number, b: number): unknown };
const core = () => (globalThis as unknown as { SafeTripCore: Core }).SafeTripCore;

async function sha16(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
function loadBundle(): Promise<void> {
  if ((globalThis as { SafeTripCore?: unknown }).SafeTripCore) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script"); // script-src 'self' (no eval): the same file the service reads from assets
    s.src = "./agent/core.iife.js"; s.onload = () => res(); s.onerror = () => rej(new Error("agent bundle load failed"));
    document.head.appendChild(s);
  });
}

// ---- 9p: same bundle in WebView V8 and in QuickJS on the phone, against the desktop hash
export async function checkAgentParity(): Promise<Out> {
  const t0 = performance.now(); await loadBundle(); const tl = performance.now() - t0;
  const t1 = performance.now();
  const out = JSON.stringify({ sim: core().simulate(80), reach: core().reach(20000, 100000, 42, 3000) });
  const tc = performance.now() - t1;
  const v8 = { sha16: await sha16(out), load_ms: +tl.toFixed(1), call_ms: +tc.toFixed(1), bytes: out.length };
  let qjs: Record<string, unknown> | null = null;
  if (isNative()) { const q = await TripAgent.parity(); qjs = { ...q, output: undefined, output_equals_v8: q.output === out }; }
  const ok = v8.sha16 === EXPECTED && (!isNative() || qjs?.identical === true);
  return { status: ok ? "ok" : "error", reason: `V8 ${v8.sha16} / QuickJS ${qjs?.sha16 ?? "n/a"} / expected ${EXPECTED}`, data: { webview_v8: v8, quickjs_android: qjs } };
}

// ---- 9s / 9r / 9e: start -> screen off 3-5 min (optionally swipe app away) -> reopen -> result
export async function startAgent(): Promise<Out> {
  needNative();
  const r = await TripAgent.start({ demo: true });
  return { reason: "service started: lock the screen 3-5 min (optionally swipe the app from recents), reopen, press '9 · Agent result'", data: r };
}
export async function agentResult(): Promise<Out> {
  needNative();
  const g = await TripAgent.getState();
  const s = g.status;
  if (!s) throw new CheckError("skipped", "no status.json yet (start the agent first)");
  const checks = {
    service_running_or_stopped_cleanly: s.running || !!s.stop_reason,
    steps_while_screen_off: s.steps_screen_off > 0,
    gnss_fixes_while_screen_off: s.gnss_fixes_screen_off > 0,
    outbox_rows: (g.outbox?.rows ?? 0) > 0,
    state_file: g.state !== null,
    quickjs_parity_in_service: s.parity?.identical === true,
    no_errors: s.errors_n === 0,
  };
  const n = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  const status = passed === n ? "ok" : checks.steps_while_screen_off && checks.outbox_rows ? "partial" : "error";
  const avg = s.steps ? (s.qjs_step_ms_total ?? 0) / s.steps : null;
  return {
    status,
    reason: `${passed}/${n}: steps ${s.steps} (${s.steps_screen_off} screen-off), GNSS ${s.gnss_fixes} (${s.gnss_fixes_screen_off} screen-off), outbox ${g.outbox?.rows}, max gap ${Math.round(s.max_step_gap_ms / 1000)} s, avg step ${avg?.toFixed(3)} ms`,
    data: { checks, avg_step_ms: avg, ...g },
  };
}
export async function stopAgent(): Promise<Out> { needNative(); await TripAgent.stop(); return { reason: "stop sent" }; }

// ---- agent panel: renders the service-owned state whenever the WebView (re)opens
export function renderAgent(s: AgentStatus | null, el: HTMLElement): void {
  if (!s) { el.textContent = "agent: no status yet"; return; }
  const age = s.updated_wall ? Math.round((Date.now() - s.updated_wall) / 1000) : -1;
  el.textContent = `agent ${s.running ? "RUNNING" : "stopped"} pid ${s.pid} · mode ${s.mode ?? "?"} · steps ${s.steps} (screen-off ${s.steps_screen_off}) · GNSS ${s.gnss_fixes} (screen-off ${s.gnss_fixes_screen_off}) · outbox ${s.outbox_rows ?? 0} · notif ${s.notifies} · parity ${s.parity?.identical ?? "?"} · updated ${age}s ago`
    + (s.last_error ? ` · ERR ${s.last_error}` : "") + (s.gnss_error ? ` · GNSS ${s.gnss_error}` : "");
}
export async function initAgentPanel(el: HTMLElement): Promise<void> {
  if (!isNative()) { el.textContent = "agent: browser (no service)"; return; }
  await TripAgent.addListener("agentState", (s) => renderAgent(s, el)).catch(() => {});
  const g = await TripAgent.getState().catch((e: Error) => { el.textContent = "agent getState error: " + e.message; return null; });
  if (!g) return;
  renderAgent(g.status, el);
  if (g.status) line(`agent on reopen: running_in_this_process=${g.service_running_in_this_process} ui_pid=${g.ui_pid} steps=${g.status.steps} outbox=${g.outbox?.rows}`);
}

// ---- 10c: llama.cpp via llamatik (GGUF side-loaded with adb push)
export async function checkLlm(): Promise<Out> {
  needNative();
  const st = await LlmRuntime.status();
  if (!st.native_lib.startsWith("loaded")) return { status: "error", reason: "native lib: " + st.native_lib, data: st };
  if (!st.gguf_files.length) return { status: "partial", reason: `llama_jni loaded (${st.lib_load_ms?.toFixed(0)} ms); no GGUF: adb push <model>.gguf ${st.models_dir}/`, data: st };
  const ld = await LlmRuntime.load({ nCtx: 1024, threads: 4, maxTokens: 48 });
  if (!ld.ok) return { status: "error", reason: "initGenerateModel returned false", data: { st, ld } };
  const prompt = "<|im_start|>user\nНазови три правила безопасности при поездке по пустыне. Кратко.<|im_end|>\n<|im_start|>assistant\n";
  const c = await LlmRuntime.complete({ prompt });
  return { status: c.error ? "error" : "ok", reason: `load ${Math.round(ld.load_ms)} ms, TTFT ${Math.round(c.ttft_ms)} ms, ${c.decode_tokens_per_s.toFixed(1)} tok/s (${c.deltas} deltas)`, data: { st, ld, c } };
}

// ---- 8s: SMS handoff via smsto: (R4b SmsHandoff)
export async function checkSmsto(): Promise<Out> {
  needNative();
  const r = await SmsHandoff.compose({ to: "+77000000000", body: "SOS: Remiel PoC test. 43.6500,51.2000 ±15m. Не отправляйте это сообщение." });
  return { status: r.launched ? "ok" : "error", reason: "SMS app should open with number + body pre-filled (user must press Send)", data: r };
}
