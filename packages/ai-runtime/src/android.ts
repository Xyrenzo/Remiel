import type { Embedder, LlmRuntime } from '@remiel/contracts/ai-runtime';
import type { EmbeddingModel, TokenizerAssets } from './index.ts';
import { E5_SMALL } from './index.ts';
import { createEmbedder, threadCount } from './embedder.ts';
import { createLlmRuntime } from './llm.ts';

// Structural subset of mobile-bridge.ts so this package does not register global plugins.
export interface AndroidModelRef { path: string; sha256: string; threads?: number }
export interface AndroidEmbedderBridge {
  load(options: AndroidModelRef): Promise<unknown>;
  run(options: { inputIds: number[]; attentionMask: number[] }): Promise<{ embedding: number[]; dim: number }>;
  release(): Promise<void>;
}
export interface AndroidLlmBridge {
  status(): Promise<{ available: boolean; supportsGrammar?: boolean }>;
  load(options: AndroidModelRef & { nCtx?: number }): Promise<unknown>;
  complete(options: {
    prompt: string; systemPrompt?: string; grammar: string; maxTokens: number; temperature: 0;
  }): Promise<{ text: string; aborted: boolean; grammarApplied?: boolean }>;
  abort(): Promise<void>;
  unload(): Promise<void>;
}

export function createAndroidEmbedder(
  plugin: AndroidEmbedderBridge,
  ref: AndroidModelRef,
  assets: TokenizerAssets,
  model: EmbeddingModel = E5_SMALL,
): Embedder {
  if (model.pooling !== 'mean') throw new Error('Android plugin uses mean pooling');
  return createEmbedder(model, () => assets, async () => {
    await plugin.load({ ...ref, threads: threadCount(ref.threads) });
    return {
      async run({ ids, mask }) {
        const result = await plugin.run({ inputIds: ids, attentionMask: mask });
        if (result.dim !== model.dimensions) throw new Error('Unexpected Android embedding dimension');
        return Float32Array.from(result.embedding);
      },
      dispose: () => plugin.release(),
    };
  });
}

export function createAndroidLlm(
  modelId: string,
  plugin: AndroidLlmBridge,
  ref: AndroidModelRef & { nCtx?: number },
): LlmRuntime {
  return createLlmRuntime(modelId, async () => {
    const status = await plugin.status();
    if (!status.available || !status.supportsGrammar) throw new Error('Native constrained LLM unavailable');
    await plugin.load({ ...ref, threads: threadCount(ref.threads) });
    return {
      async complete(request, signal) {
        const abortNative = () => { void plugin.abort().catch(() => {}); };
        signal.addEventListener('abort', abortNative, { once: true });
        try {
          signal.throwIfAborted();
          const result = await plugin.complete({
            prompt: request.prompt, systemPrompt: request.systemPrompt, grammar: request.grammar,
            maxTokens: request.maxTokens, temperature: 0,
          });
          if (!result.grammarApplied || result.aborted) throw new Error('No constrained native completion');
          return result.text;
        } finally {
          signal.removeEventListener('abort', abortNative);
        }
      },
      dispose: () => plugin.unload(),
    };
  });
}
