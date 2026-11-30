import type { Embedder } from '@remiel/contracts/ai-runtime';
import type { EmbeddingModel, TokenizerAssets } from './index.ts';
import { createEmbedder } from './embedder.ts';
import { ortSession } from './ort.ts';

export interface WebModelAssets extends TokenizerAssets {
  weights: ArrayBuffer | Uint8Array;
}

/** Binary and WASM paths must be resolved from the bundled application. */
export function createWebEmbedder(model: EmbeddingModel, assets: WebModelAssets, wasmPaths: { wasm: string; mjs?: string }): Embedder {
  return createEmbedder(model, () => assets, async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = wasmPaths;
    const bytes = assets.weights instanceof Uint8Array ? assets.weights : new Uint8Array(assets.weights);
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    return ortSession(session, ort.Tensor, model);
  });
}
