// JS facades of the LOCAL Kotlin plugins in android/app/src/main/java/kz/remiel/mobilepoc/
// (registered in MainActivity via registerPlugin(...); no npm package).
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface CellReading {
  type: "lte" | "nr" | "gsm" | "wcdma" | "tdscdma" | "cdma" | "unknown";
  registered: boolean | null;
  dbm: number | null;
  asu_level: number | null;
  level_0_4: number | null;
  // LTE
  rsrp?: number | null; rsrq?: number | null; rssnr?: number | null; rssi?: number | null; cqi?: number | null; ta?: number | null;
  // NR
  ss_rsrp?: number | null; ss_rsrq?: number | null; ss_sinr?: number | null; csi_rsrp?: number | null; csi_rsrq?: number | null; csi_sinr?: number | null;
  // GSM / WCDMA
  ber?: number | null; ecno?: number | null;
  // identity (from CellInfo only)
  mcc?: string | null; mnc?: string | null; ci?: number | null; tac?: number | null; pci?: number | null; earfcn?: number | null;
  source: "signal_strength" | "cell_info";
  null_fields: string[];
}
export interface CellSnapshot {
  ts: number;
  sdk_int: number;
  network_type: string;            // TelephonyManager.getDataNetworkType -> name
  data_state: string;              // DATA_CONNECTED / DISCONNECTED / ...
  data_activity: string | null;
  sim_state: string;
  operator: string | null;         // networkOperatorName
  operator_numeric: string | null; // MCC+MNC
  roaming: boolean | null;
  connectivity: { active_transport: string[]; internet: boolean; validated: boolean; not_metered: boolean | null; link_down_kbps: number | null; link_up_kbps: number | null } | null;
  service_state: string | null;
  cells: CellReading[];
  permissions: { read_phone_state: string; fine_location: string };
  null_reasons: Record<string, string>;
  errors: string[];
}
export interface CellSignalPlugin {
  checkPermissions(): Promise<{ phone: string; location: string }>;
  requestPermissions(): Promise<{ phone: string; location: string }>;
  getSnapshot(): Promise<CellSnapshot>;
  startListening(): Promise<{ mode: "TelephonyCallback" | "PhoneStateListener" }>;
  stopListening(): Promise<void>;
  addListener(event: "signal", cb: (s: CellSnapshot & { trigger: string }) => void): Promise<PluginListenerHandle>;
}
export const CellSignal = registerPlugin<CellSignalPlugin>("CellSignal");

export interface BtClassicPlugin {
  listBonded(): Promise<{ enabled: boolean; adapter_present: boolean; permission: string; devices: Array<{ name: string | null; address: string; type: string; bond_state: string; device_class: number | null; major_class: number | null; uuids: string[] }> }>;
}
export const BtClassic = registerPlugin<BtClassicPlugin>("BtClassic");

export interface OrtEmbedPlugin {
  /** Loads an ONNX model from APK assets (path relative to assets/, e.g. "public/models/.../model_quantized.onnx"). */
  load(opts: { assetPath: string; threads?: number }): Promise<{ load_ms: number; ort_version: string; inputs: string[]; outputs: string[]; model_bytes: number }>;
  /** Runs one forward pass with ids produced by the JS tokenizer; returns mean-pooled, L2-normalised embedding. */
  embed(opts: { inputIds: number[]; attentionMask: number[] }): Promise<{ ms: number; dim: number; embedding: number[] }>;
  release(): Promise<void>;
}
export const OrtEmbed = registerPlugin<OrtEmbedPlugin>("OrtEmbed");

/** R4b `TripAgent`: TripAgentService (FGS location) hosting QuickJS + the PSP bundle `public/agent/core.iife.js`. */
export interface AgentStatus {
  running: boolean; demo: boolean; pid: number; started_wall: number; restored_by_system: boolean; state_restored_from_file?: boolean;
  steps: number; steps_screen_off: number; gnss_fixes: number; gnss_fixes_screen_off: number; enqueued: number; flush_requests: number; notifies: number;
  max_step_gap_ms: number; last_step_wall?: number; last_step_ms?: number; qjs_step_ms_total?: number; qjs_load_ms?: number; qjs_version?: string;
  bundle_sha16?: string; parity?: { sha16: string; expected: string; identical: boolean; ms: number; bytes: number };
  mode?: string; outbox_rows?: number; last_sample?: unknown; last_effects?: unknown; last_net?: unknown; last_fix?: unknown;
  last_error?: string; errors_n: number; gnss_error?: string; stop_reason?: string; task_removed_wall?: number; updated_wall?: number;
}
export interface TripAgentPlugin {
  start(o: { demo?: boolean; resume?: boolean }): Promise<{ started: boolean; already_running: boolean; notifications: string }>;
  stop(): Promise<void>;
  getState(): Promise<{ service_running_in_this_process: boolean; ui_pid: number; status: AgentStatus | null; state: unknown; outbox: { rows: number; by_kind: Record<string, number>; last: unknown[] } }>;
  parity(): Promise<{ qjs_version: string; bundle_sha16: string; sha16: string; expected: string; identical: boolean; bytes: number; load_ms: number; call_ms: number; single_step_ms: number; output: string }>;
  addListener(event: "agentState", cb: (s: AgentStatus) => void): Promise<PluginListenerHandle>;
}
export const TripAgent = registerPlugin<TripAgentPlugin>("TripAgent");

/** R4b §4 `LlmRuntime` over com.llamatik:library-android (llama.cpp). */
export interface LlmRuntimePlugin {
  status(): Promise<{ sdk_int: number; abis: string[]; models_dir: string; gguf_files: Array<{ path: string; bytes: number }>; loaded: string | null; native_lib: string; lib_load_ms?: number }>;
  load(o: { path?: string; nCtx?: number; threads?: number; maxTokens?: number }): Promise<{ ok: boolean; path: string; bytes: number; load_ms: number; n_ctx: number; threads: number; chat_template: string }>;
  complete(o: { prompt: string }): Promise<{ text: string; deltas: number; ttft_ms: number; total_ms: number; decode_tokens_per_s: number; error?: string }>;
  abort(): Promise<void>;
  unload(): Promise<void>;
  addListener(event: "llmToken", cb: (e: { n: number; text: string }) => void): Promise<PluginListenerHandle>;
}
export const LlmRuntime = registerPlugin<LlmRuntimePlugin>("LlmRuntime");

/** R4b `SmsHandoff`: ACTION_SENDTO smsto: (user presses Send). */
export interface SmsHandoffPlugin { compose(o: { to: string; body: string }): Promise<{ launched: boolean; handler?: string; uri?: string; error?: string }> }
export const SmsHandoff = registerPlugin<SmsHandoffPlugin>("SmsHandoff");
