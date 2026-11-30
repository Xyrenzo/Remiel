export type { Embedder, EmbeddingPurpose, LlmCompletionRequest, LlmRuntime } from '@remiel/contracts/ai-runtime';

export const BGE_M3 = {
  modelId: 'Xenova/bge-m3@4de13258303883538bd53b696b452bf8099f0858:q8:cls:256',
  dimensions: 1024,
  maxTokens: 256,
  pooling: 'cls',
  e5Prefixes: false,
} as const;

export const E5_SMALL = {
  modelId: 'Xenova/multilingual-e5-small@761b726dd34fb83930e26aab4e9ac3899aa1fa78:q8:mean:256',
  dimensions: 384,
  maxTokens: 256,
  pooling: 'mean',
  e5Prefixes: true,
} as const;

export interface EmbeddingModel {
  modelId: string;
  dimensions: number;
  maxTokens: number;
  pooling: 'mean' | 'cls';
  e5Prefixes: boolean;
}

export interface TokenizerAssets {
  tokenizer: object;
  config: object;
}
