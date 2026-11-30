import type { LlmCompletionRequest, LlmRuntime } from '@remiel/contracts/ai-runtime';

interface LlmSession {
  complete(request: LlmCompletionRequest, signal: AbortSignal): Promise<string>;
  dispose(): Promise<void>;
}

export function createLlmRuntime(modelId: string, open: () => Promise<LlmSession>): LlmRuntime {
  let loaded: Promise<LlmSession> | undefined;
  let active: { controller: AbortController; done: Promise<string> } | undefined;
  let closed = false;
  function getSession() {
    if (closed) throw new Error('LLM runtime disposed');
    loaded ??= open().catch(error => {
      loaded = undefined;
      throw error;
    });
    return loaded;
  }
  async function abort() {
    active?.controller.abort();
    await active?.done.catch(() => {});
  }
  return {
    modelId,
    async load(signal) {
      signal?.throwIfAborted();
      await getSession();
      signal?.throwIfAborted();
    },
    async complete(request) {
      if (active) throw new Error('LLM completion already active');
      if (!request.grammar.trim() || !Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1) {
        throw new Error('Invalid grammar or token limit');
      }
      const controller = new AbortController();
      const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal;
      const done = (async () => {
        signal.throwIfAborted();
        const session = await getSession();
        signal.throwIfAborted();
        const text = await session.complete(request, signal);
        signal.throwIfAborted();
        return text;
      })();
      active = { controller, done };
      try {
        return await done;
      } finally {
        active = undefined;
      }
    },
    abort,
    async dispose() {
      closed = true;
      await abort();
      const session = await loaded;
      loaded = undefined;
      await session?.dispose();
    },
  };
}
