// Whether a model fits into this phone, and how to load it. A model that does not fit is not refused by
// the system: its memory-mapped weights are dropped and read again from storage for every token, and
// the answer arrives at a fraction of a token per second.
//
// Sizes of the llama.cpp buffers come from llama.cpp b12855 on the PC (progress/MOBILE-FIX.md):
// the compute buffer is about 1 MiB per batch token for the 150-250k token vocabularies of the
// catalogue (500 MiB at the default batch of 512), the key-value cache 12-18 KiB per context token.
// The total was checked on a 3.8 GB phone: Qwen3.5 0.8B at batch 64 used about 505 MB of mapped
// weights and 450-480 MB of other memory (resident and swapped).
import type { CatalogModel } from "./catalog.ts";
import type { DeviceInfo } from "./ports.ts";

/** Rounded up from the measured maxima. */
export const COMPUTE_BYTES_PER_BATCH_TOKEN = 1.1 * 1024 * 1024;
export const CACHE_BYTES_PER_CONTEXT_TOKEN = 24 * 1024;
/** Tokenizer, output buffer and the runtime's own allocations. */
export const RUNTIME_BYTES = 100e6;
/** Android can free a little more than it reports as available by closing cached apps. */
export const AVAILABLE_SLACK = 1.1;

/** Phones sold with 3-4 GB of RAM report less than this. */
const LOW_RAM_BYTES = 5e9;
const SMALL_PROFILE = { nCtx: 1024, nBatch: 64 } as const;
const BATCH = 128;
export const MAX_OUTPUT_TOKENS = 384;

export type MemoryVerdict = "ok" | "low_memory" | "too_small";

export type MemoryDevice = Pick<DeviceInfo, "totalRamBytes" | "availRamBytes" | "lowMemory">;
type SizedModel = Pick<CatalogModel, "bytes" | "stateBytes" | "minRamGb" | "contextTokens">;

export interface LoadPlan {
  nCtx: number;
  nBatch: number;
  maxOutputTokens: number;
  /** Memory the loaded model needs to stay resident. */
  neededBytes: number;
  availableBytes: number;
  /**
   * "too_small": the phone is below the model's class. "low_memory": it can be loaded, but it will not
   * stay in memory, so it will be very slow or the app may be closed.
   */
  verdict: MemoryVerdict;
}

export function neededBytes(model: Pick<CatalogModel, "bytes" | "stateBytes">, nCtx: number, nBatch: number): number {
  return Math.ceil(model.bytes + model.stateBytes + nCtx * CACHE_BYTES_PER_CONTEXT_TOKEN +
    nBatch * COMPUTE_BYTES_PER_BATCH_TOKEN + RUNTIME_BYTES);
}

export function loadPlan(model: SizedModel, device: MemoryDevice): LoadPlan {
  const fits = (bytes: number) => !device.lowMemory && bytes <= device.availRamBytes * AVAILABLE_SLACK;
  let profile: { nCtx: number; nBatch: number } = { nCtx: model.contextTokens, nBatch: BATCH };
  if (device.totalRamBytes < LOW_RAM_BYTES || !fits(neededBytes(model, profile.nCtx, profile.nBatch))) {
    profile = { nCtx: Math.min(model.contextTokens, SMALL_PROFILE.nCtx), nBatch: SMALL_PROFILE.nBatch };
  }
  const needed = neededBytes(model, profile.nCtx, profile.nBatch);
  return {
    ...profile,
    // The answer may take a quarter of a short context; the rest holds the rules, notes and question.
    maxOutputTokens: Math.min(MAX_OUTPUT_TOKENS, Math.floor(profile.nCtx / 4)),
    neededBytes: needed,
    availableBytes: device.availRamBytes,
    // A phone sold with N GB reports somewhat less than N * 10^9 bytes of usable memory.
    verdict: device.totalRamBytes < model.minRamGb * 0.85e9 ? "too_small" : fits(needed) ? "ok" : "low_memory",
  };
}

const tierOrder: Record<CatalogModel["tier"], number> = { default: 0, light: 1, mini: 2, alternative: 3, imported: 4 };

/**
 * The model to suggest: the most capable catalogue tier that fits now, otherwise the smallest one the
 * phone's class allows. Imported files are the user's own choice and are never suggested.
 */
export function recommendModel(models: readonly CatalogModel[], device: MemoryDevice): CatalogModel | null {
  const offered = models.filter(model => model.tier === "default" || model.tier === "light" || model.tier === "mini")
    .sort((a, b) => tierOrder[a.tier] - tierOrder[b.tier]);
  const plans = offered.map(model => ({ model, verdict: loadPlan(model, device).verdict }));
  return plans.find(plan => plan.verdict === "ok")?.model ??
    plans.filter(plan => plan.verdict !== "too_small").sort((a, b) => a.model.bytes - b.model.bytes)[0]?.model ?? null;
}

/**
 * What to offer instead of a model that does not fit: the most capable smaller model among `models`
 * that fits, otherwise the smallest smaller one. `ready` limits it to files already on the phone.
 */
export function smallerModel(
  model: CatalogModel, models: readonly CatalogModel[], device: MemoryDevice, ready: (id: string) => boolean = () => true,
): CatalogModel | null {
  const smaller = models.filter(other => other.bytes < model.bytes && ready(other.id) &&
    loadPlan(other, device).verdict !== "too_small").sort((a, b) => b.bytes - a.bytes);
  return smaller.find(other => loadPlan(other, device).verdict === "ok") ?? smaller.at(-1) ?? null;
}

/**
 * Threads for generating tokens: half of the cores, two to four. Measured on a big.LITTLE Helio G85
 * (two A75, six A55): four threads gave 2.3-2.6 tokens/s and two gave 1.4-2.1, so the thread count
 * is not limited to the two big cores. llamatik itself reads the prompt with four threads.
 */
export function chatThreads(cpuCores: number): number {
  return Math.max(2, Math.min(4, Math.floor(cpuCores / 2)));
}
