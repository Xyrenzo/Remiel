import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Embedder, LlmRuntime } from '@remiel/contracts/ai-runtime';
import type { EmbeddingModel } from './index.ts';
import { createEmbedder, threadCount } from './embedder.ts';
import { ortSession } from './ort.ts';
import { createLlmRuntime } from './llm.ts';

export function createNodeEmbedder(model: EmbeddingModel, modelDirectory: string, threads = 4): Embedder {
  return createEmbedder(model, async () => {
    const [tokenizer, config] = await Promise.all(
      ['tokenizer.json', 'tokenizer_config.json'].map(name => readFile(join(modelDirectory, name), 'utf8')),
    );
    return { tokenizer: JSON.parse(tokenizer!), config: JSON.parse(config!) };
  }, async () => {
    const ort = await import('onnxruntime-node');
    const session = await ort.InferenceSession.create(join(modelDirectory, 'onnx', 'model_quantized.onnx'), {
      executionProviders: ['cpu'], executionMode: 'sequential',
      intraOpNumThreads: threadCount(threads), interOpNumThreads: 1,
    });
    return ortSession(session, ort.Tensor, model);
  });
}

export interface NodeLlmOptions {
  modelId: string;
  modelPath: string;
  contextSize?: number;
  threads?: number;
  chat?: 'qwen3' | 'auto';
}

export function createNodeLlm(options: NodeLlmOptions): LlmRuntime {
  return createLlmRuntime(options.modelId, async () => {
    const { getLlama, LlamaChatSession, QwenChatWrapper } = await import('node-llama-cpp');
    const llama = await getLlama({ gpu: false, build: 'never', maxThreads: threadCount(options.threads) });
    const model = await llama.loadModel({ modelPath: options.modelPath });
    const grammars = new Map<string, Awaited<ReturnType<typeof llama.createGrammar>>>();
    try {
      const context = await model.createContext({ threads: threadCount(options.threads), contextSize: options.contextSize ?? 2048 });
      const sequence = context.getSequence();
      return {
        async complete(request, signal) {
          let grammar = grammars.get(request.grammar);
          if (!grammar) {
            grammar = await llama.createGrammar({ grammar: request.grammar, trimWhitespaceSuffix: false });
            // Evidence selection grammars vary by question.
            if (grammars.size >= 32) grammars.clear();
            grammars.set(request.grammar, grammar);
          }
          const session = new LlamaChatSession({
            contextSequence: sequence,
            systemPrompt: request.systemPrompt,
            chatWrapper: options.chat === 'qwen3' ? new QwenChatWrapper({ thoughts: 'discourage' }) : 'auto',
          });
          try {
            return await session.prompt(request.prompt, {
              grammar, maxTokens: request.maxTokens, temperature: 0, seed: 0,
              signal, repeatPenalty: false,
            });
          } finally {
            session.dispose({ disposeSequence: false });
            await sequence.clearHistory();
          }
        },
        dispose: () => model.dispose(),
      };
    } catch (error) {
      await model.dispose();
      throw error;
    }
  });
}
