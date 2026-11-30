import { Tokenizer } from '@huggingface/tokenizers';
import type { Embedder } from '@remiel/contracts/ai-runtime';
import type { EmbeddingModel, TokenizerAssets } from './index.ts';

type TokenInputs = { ids: number[]; mask: number[] };

interface EmbeddingSession {
  run(input: TokenInputs): Promise<Float32Array>;
  dispose(): Promise<void>;
}

export function normalize(values: Float32Array, dimensions: number): Float32Array {
  if (values.length !== dimensions) throw new Error('Wrong embedding dimension');
  let squares = 0;
  for (const value of values) squares += value * value;
  if (!Number.isFinite(squares) || squares === 0) throw new Error('Invalid embedding vector');
  return values.map(value => value / Math.sqrt(squares));
}

export function threadCount(threads = 4): number {
  if (!Number.isInteger(threads) || threads < 1) throw new RangeError('Invalid inference thread count');
  return Math.min(threads, 4);
}

export function createEmbedder(
  model: EmbeddingModel,
  assets: () => TokenizerAssets | Promise<TokenizerAssets>,
  open: () => Promise<EmbeddingSession>,
): Embedder {
  async function initialize() {
    const { tokenizer, config } = await assets();
    const tokenizerInstance = new Tokenizer(tokenizer, config);
    const session = await open();
    return { tokenizerInstance, session };
  }
  let loaded: ReturnType<typeof initialize> | undefined;
  let closed = false;
  let queued: Promise<unknown> = Promise.resolve();
  function getSession() {
    if (closed) throw new Error('Embedder disposed');
    loaded ??= initialize().catch(error => {
      loaded = undefined;
      throw error;
    });
    return loaded;
  }
  return {
    modelId: model.modelId,
    dimensions: model.dimensions,
    async load(signal) {
      signal?.throwIfAborted();
      await getSession();
      signal?.throwIfAborted();
    },
    async embed(texts, purpose, signal) {
      const operation = queued.then(async () => {
        signal?.throwIfAborted();
        if (texts.length === 0) return [];
        const { tokenizerInstance, session } = await getSession();
        const vectors: Float32Array[] = [];
        for (const text of texts) {
          signal?.throwIfAborted();
          const input = model.e5Prefixes ? `${purpose}: ${text}` : text;
          const encoded = tokenizerInstance.encode(input.normalize('NFC'), { add_special_tokens: true });
          const count = model.maxTokens;
          const ids = encoded.ids.length > count
            ? [...encoded.ids.slice(0, count - 1), encoded.ids.at(-1)!]
            : encoded.ids;
          const mask = encoded.attention_mask.slice(0, ids.length);
          vectors.push(normalize(await session.run({ ids, mask }), model.dimensions));
        }
        signal?.throwIfAborted();
        return vectors;
      });
      queued = operation.catch(() => {});
      return operation;
    },
    async dispose() {
      closed = true;
      await queued;
      const result = await loaded;
      loaded = undefined;
      await result?.session.dispose();
    },
  };
}
