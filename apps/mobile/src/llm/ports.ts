// What the model manager and the chat need from the platform. The Android plugins implement it
// (ModelStorePlugin.kt, LlmRuntimePlugin.kt); tests inject fakes.

export interface DeviceInfo {
  totalRamBytes: number;
  availRamBytes: number;
  lowMemory: boolean;
  freeStorageBytes: number;
  online: boolean;
  unmetered: boolean;
  cpuCores: number;
  abis: string[];
  sdk: number;
}

export type DownloadPause = "waiting_wifi" | "waiting_network" | "waiting_retry" | "paused";

export interface DownloadState {
  status: "none" | "pending" | "running" | "paused" | "failed" | "successful";
  bytes?: number;
  total?: number;
  reason?: string | null;
}

export interface FileState {
  /** Size of the installed file, -1 when absent. */
  bytes: number;
  /** Size of the unverified download, -1 when absent. */
  partBytes: number;
  /** Digest recorded when this exact file was last hashed. */
  verifiedSha256: string | null;
  download: DownloadState;
}

export type ImportResult =
  | { cancelled: true }
  | { cancelled: false; path: string; name: string; bytes: number; sha256: string };

export interface ModelProgress {
  phase: "verify" | "import";
  path: string;
  done: number;
  total: number;
}

export interface ListenerHandle {
  remove(): Promise<void> | void;
}

export interface ModelStorePort {
  deviceInfo(): Promise<DeviceInfo>;
  inspect(options: { path: string }): Promise<FileState>;
  startDownload(options: { path: string; url: string; title: string; allowMetered: boolean }): Promise<void>;
  cancelDownload(options: { path: string }): Promise<void>;
  /** Hashes the download and installs it only when size and digest match. */
  install(options: { path: string; sha256: string; bytes: number }): Promise<{ ok: boolean; actualSha256: string | null }>;
  remove(options: { path: string }): Promise<void>;
  importModel(): Promise<ImportResult>;
  cancelImport(): Promise<void>;
  addListener(event: "modelProgress", listener: (progress: ModelProgress) => void): Promise<ListenerHandle>;
}

export interface CompletionOptions {
  prompt: string;
  maxTokens: number;
  stop: string[];
  temperature: number;
  topK: number;
  topP: number;
  repeatPenalty: number;
  requestId: string;
}

export interface CompletionResult {
  text: string;
  deltas: number;
  ttft_ms: number | null;
  total_ms: number;
  decode_tokens_per_s: number;
  aborted: boolean;
}

export interface LlmStatus {
  available: boolean;
  loaded: string | null;
  error: string | null;
}

export interface LlmPort {
  status(): Promise<LlmStatus>;
  load(options: { path: string; sha256: string; nCtx: number; nBatch: number; threads: number }): Promise<{ load_ms: number }>;
  complete(options: CompletionOptions): Promise<CompletionResult>;
  abort(): Promise<void>;
  unload(): Promise<void>;
  addListener(event: "llmToken", listener: (delta: { requestId: string; text: string }) => void): Promise<ListenerHandle>;
  addListener(event: "llmUnloaded", listener: (event: { reason: string }) => void): Promise<ListenerHandle>;
}

/** localStorage-shaped; reads and writes may throw. */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
