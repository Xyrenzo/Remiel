// Android Capacitor bridge. This module also describes the browser adapter boundary.
export type MobileJson = null | boolean | number | string | MobileJson[] | MobileObject;
export interface MobileObject { [key: string]: MobileJson }
export type MobilePermission = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';
export interface MobileListener { remove(): Promise<void> }

export interface MobileCellSample {
  t: number;
  rat: string | null;
  rsrp: number | null;
  rsrq: number | null;
  sinr: number | null;
  rssi: number | null;
  level: number | null;
  validated: boolean;
  transport: 'cellular' | 'wifi' | 'ethernet' | 'vpn' | 'bluetooth' | 'other' | 'none';
  available: boolean;
}

export interface MobileCellSignalPlugin {
  getSnapshot(): Promise<MobileCellSample>;
  startListening(): Promise<void>;
  stopListening(): Promise<void>;
  addListener(event: 'signal', listener: (sample: MobileCellSample) => void): Promise<MobileListener>;
}

export type MobileObdConnection =
  | { kind: 'spp'; address: string; uuid?: string }
  | { kind: 'ble'; address: string; serviceUuid: string; writeUuid: string; notifyUuid: string };
export interface MobileObdDevice { address: string; name: string | null }
export interface MobileObdPlugin {
  getBondedDevices(): Promise<{ devices: MobileObdDevice[] }>;
  scan(options?: { timeoutMs?: number; serviceUuid?: string }): Promise<{ devices: MobileObdDevice[] }>;
  open(options: MobileObdConnection): Promise<void>;
  /** One complete, CR-terminated ASCII ELM command. Validate it with @remiel/vehicle before calling. */
  write(options: { ascii: string }): Promise<void>;
  /** Returns through the delimiter, retaining subsequent bytes for the next read. */
  readUntil(options: { delimiter: string; timeoutMs: number }): Promise<{ ascii: string }>;
  close(): Promise<void>;
}

export interface MobileGnssFix {
  t: number;
  mono_ms: number;
  lat: number;
  lon: number;
  acc_m: number | null;
  speed_mps: number | null;
  bearing: number | null;
  provider: string | null;
}

export interface MobileSyncTarget {
  /** Base URL of the local PSP simulator. */
  endpoint: string;
  /** Optional for a new trip. Required for direct Outbox.flush calls. */
  token?: string;
}
export interface MobileTripStart {
  tripId: string;
  plan?: MobileObject;
  config?: MobileObject;
  sync?: MobileSyncTarget;
  obd?: MobileObdConnection;
  /** WebView uses the A(iv) best-effort adapter while the native service owns I/O. */
  runtime?: 'quickjs' | 'webview';
  /** App language at trip start; native notifications use it (values-kk / values-en / default ru). */
  language?: 'kk' | 'ru' | 'en';
}
export interface MobileTripSnapshot<State = MobileObject> {
  running: boolean;
  tripId: string | null;
  runtime: 'quickjs' | 'webview' | null;
  state: State | null;
  restored: boolean;
  steps: number;
  stepsWhileScreenOff: number;
  maxStepGapMs: number;
  pending: number;
  error: string | null;
  pid: number;
  quickjsParity: boolean | null;
  lastSync: MobileSyncResult | null;
}
export interface MobileAgentInputEnvelope<Input = MobileObject, State = MobileObject> {
  id: number;
  input: Input;
  state: State;
  now: { wall_ms: number; mono_ms: number };
}
export interface MobileTripAgentPlugin<State = MobileObject, Command = MobileObject, Input = MobileObject, Effect = MobileObject> {
  /** Start after the Activity has resumed and foreground location is granted. */
  start(options: MobileTripStart): Promise<void>;
  stop(): Promise<void>;
  command(command: Command): Promise<void>;
  getState(): Promise<MobileTripSnapshot<State>>;
  addListener(event: 'agentState', listener: (snapshot: MobileTripSnapshot<State>) => void): Promise<MobileListener>;
  addListener(event: 'agentInput', listener: (entry: MobileAgentInputEnvelope<Input, State>) => void): Promise<MobileListener>;
  /** A(iv) only. Drain the pending event after a WebView reload. */
  getPendingInput(): Promise<{ entry: MobileAgentInputEnvelope<Input, State> | null }>;
  /** A(iv) only. The service accepts the result for its current input ID. */
  applyStep(options: { id: number; state: State; effects: Effect[] }): Promise<void>;
}

export interface MobileOutboxRecord<Payload = MobileObject> {
  seq: number;
  kind: 'ping' | 'checkpoint' | 'event';
  payload: Payload;
}
export interface MobileSyncResult {
  sent: number;
  acked_up_to: number;
  http: number | null;
  rtt_ms: number;
  error: string | null;
}
export interface MobileOutboxPlugin<Payload = MobileObject> {
  append(options: MobileOutboxRecord<Payload> & { tripId: string }): Promise<void>;
  getStatus(options: { tripId: string }): Promise<{ pending: number; acked_up_to: number }>;
  flush(options: MobileSyncTarget & { tripId: string; token: string; maxBatch?: number }): Promise<MobileSyncResult>;
}

/** Model paths are relative to the app-specific external files/models directory. */
export interface MobileModelRef { path: string; sha256: string; threads?: number }
export interface MobileModelLoaded { path: string; bytes: number; load_ms: number }
export interface MobileEmbedderPlugin {
  load(options: MobileModelRef): Promise<MobileModelLoaded>;
  run(options: { inputIds: number[]; attentionMask: number[] }): Promise<{ embedding: number[]; dim: number; ms: number }>;
  /** SHA-256 verified `.json` file from the models directory (tokenizer files). */
  readText(options: { path: string; sha256: string }): Promise<{ text: string }>;
  release(): Promise<void>;
}
export interface MobileLlmRuntimePlugin {
  status(): Promise<{ available: boolean; supportsGrammar: boolean; abis: string[]; modelsDir: string | null; loaded: string | null; error: string | null }>;
  load(options: MobileModelRef & { nCtx?: number }): Promise<MobileModelLoaded>;
  complete(options: { prompt: string; maxTokens: number; stop?: string[]; temperature: 0 }): Promise<{
    text: string;
    deltas: number;
    ttft_ms: number | null;
    total_ms: number;
    decode_tokens_per_s: number;
    aborted: boolean;
  }>;
  abort(): Promise<void>;
  unload(): Promise<void>;
  addListener(event: 'llmToken', listener: (delta: { n: number; text: string }) => void): Promise<MobileListener>;
}
export interface MobileSmsHandoffPlugin {
  compose(options: { to: string; body: string }): Promise<{ launched: boolean; error: string | null }>;
}

export type MobilePermissionName = 'location' | 'backgroundLocation' | 'bluetoothScan' | 'bluetoothConnect' | 'notifications';
export type MobilePermissionSnapshot = Record<MobilePermissionName, MobilePermission>;
export interface MobilePermissionsPlugin {
  getStatus(): Promise<MobilePermissionSnapshot>;
  request(options: { permission: MobilePermissionName }): Promise<MobilePermissionSnapshot>;
  openSettings(): Promise<void>;
}

export interface MobileBridgePlugins {
  CellSignal: MobileCellSignalPlugin;
  ObdTransport: MobileObdPlugin;
  TripAgent: MobileTripAgentPlugin;
  Outbox: MobileOutboxPlugin;
  Embedder: MobileEmbedderPlugin;
  LlmRuntime: MobileLlmRuntimePlugin;
  SmsHandoff: MobileSmsHandoffPlugin;
  MobilePermissions: MobilePermissionsPlugin;
}

/** Web adapters expose the same names. Absent hardware rejects with code UNAVAILABLE.
 * Cell metrics remain null without a modem, and native background/recovery capabilities remain false.
 * Vehicle replay and the template AI generator belong to their respective TS packages.
 */
export interface MobileBridge {
  platform: 'android' | 'web';
  plugins: MobileBridgePlugins;
  capabilities: {
    foregroundService: boolean;
    stickyRestore: boolean;
    cellularMetrics: boolean;
    obdSpp: boolean;
    obdBle: boolean;
    nativeModels: boolean;
    smsHandoff: boolean;
  };
}
