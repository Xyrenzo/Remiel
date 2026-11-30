// Optional on-device models through the @remiel/ai-runtime Android adapters. Both are off by default:
// templates over lexical retrieval answer without any model. Nothing is ever downloaded; the user
// copies the files with adb, and every file is SHA-256 checked by the native plugin.
import { buildDenseIndex } from "@remiel/ai";
import type { AskKbPlace } from "@remiel/ai";
import { createAndroidEmbedder, createAndroidLlm } from "@remiel/ai-runtime/android";
import type { MobileBridgePlugins } from "@remiel/contracts/mobile-bridge";
import type { LlmRuntime } from "@remiel/contracts/ai-runtime";
import type { DenseOption } from "./assistant.ts";

/** Paths relative to Android/data/kz.remiel/files/models; hashes of the pinned files. */
export const E5_FILES = {
  weights: { path: "multilingual-e5-small.onnx", sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193" },
  tokenizer: { path: "multilingual-e5-small.tokenizer.json", sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39" },
  config: { path: "multilingual-e5-small.tokenizer_config.json", sha256: "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b" },
} as const;

export const LLM_FILE = {
  modelId: "Qwen3-1.7B-Q4_K_M", path: "qwen3-1.7b-q4_k_m.gguf",
  sha256: "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897",
} as const;

export interface AiSettings {
  dense: boolean;
  llm: boolean;
}

export const defaultAiSettings: AiSettings = { dense: false, llm: false };

export interface AiState {
  state: "off" | "ready" | "unavailable";
  detail: string | null;
}

export interface AiReport {
  dense: AiState;
  llm: AiState;
}

export interface AiPlugins {
  Embedder: MobileBridgePlugins["Embedder"];
  LlmRuntime: MobileBridgePlugins["LlmRuntime"];
}

export interface NativeAi {
  settings(): AiSettings;
  save(next: AiSettings): Promise<void>;
  /** Retrieval to pass to the assistant, or undefined for the lexical default. */
  dense(places: readonly AskKbPlace[]): Promise<DenseOption | undefined>;
  /** Loads the enabled models and reports what actually happened. */
  check(places: readonly AskKbPlace[]): Promise<AiReport>;
}

export interface SettingsStore {
  read(): string | null;
  write(value: string): void;
}

const off: AiState = { state: "off", detail: null };
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function createNativeAi(plugins: AiPlugins, store: SettingsStore): NativeAi {
  let current = read(store);
  let dense: { places: readonly AskKbPlace[]; option: Promise<DenseOption> } | undefined;
  let llm: LlmRuntime | undefined;

  async function openDense(places: readonly AskKbPlace[]): Promise<DenseOption> {
    if (!places.length) throw new Error("No knowledge base is packaged");
    const [tokenizer, config] = await Promise.all(
      [E5_FILES.tokenizer, E5_FILES.config].map(async file => JSON.parse((await plugins.Embedder.readText(file)).text) as object));
    const embedder = createAndroidEmbedder(plugins.Embedder, E5_FILES.weights, { tokenizer: tokenizer!, config: config! });
    await embedder.load();
    return { embedder, denseIndex: await buildDenseIndex(places, embedder) };
  }

  /** One index per knowledge base; a failure is retried on the next question. */
  function denseFor(places: readonly AskKbPlace[]): Promise<DenseOption> {
    if (dense?.places !== places) {
      const option = openDense(places);
      dense = { places, option };
      option.catch(() => { if (dense?.option === option) dense = undefined; });
    }
    return dense.option;
  }

  async function release() {
    const previous = dense;
    dense = undefined;
    const runtime = llm;
    llm = undefined;
    await previous?.option.then(option => option.embedder.dispose()).catch(() => {});
    await runtime?.dispose().catch(() => {});
  }

  return {
    settings: () => ({ ...current }),
    async save(next) {
      current = { dense: next.dense, llm: next.llm };
      store.write(JSON.stringify(current));
      if (!current.dense && !current.llm) await release();
    },
    async dense(places) {
      return current.dense ? denseFor(places).catch(() => undefined) : undefined;
    },
    async check(places) {
      const report: AiReport = { dense: off, llm: off };
      if (current.dense) {
        report.dense = await denseFor(places).then(
          (): AiState => ({ state: "ready", detail: null }),
          (error): AiState => ({ state: "unavailable", detail: reason(error) }));
      }
      if (current.llm) {
        llm ??= createAndroidLlm(LLM_FILE.modelId, plugins.LlmRuntime, { path: LLM_FILE.path, sha256: LLM_FILE.sha256 });
        report.llm = await llm.load().then(
          (): AiState => ({ state: "ready", detail: null }),
          (error): AiState => ({ state: "unavailable", detail: reason(error) }));
      }
      return report;
    },
  };
}

function read(store: SettingsStore): AiSettings {
  try {
    const value = JSON.parse(store.read() ?? "null") as Partial<AiSettings> | null;
    return { dense: value?.dense === true, llm: value?.llm === true };
  } catch {
    return { ...defaultAiSettings };
  }
}
