// Page side of the offline engine worker. Falls back to running the host in the page when workers are
// unavailable (old WebViews, some test runners).
import { createEngineHost } from "./engine-host.ts";
import type { EmbedCall, EngineRequest, EngineResults } from "./engine-host.ts";
import type { DenseOption } from "./assistant.ts";

export interface EngineClient {
  call<M extends EngineRequest["method"]>(request: Extract<EngineRequest, { method: M }>): Promise<EngineResults[M]>;
  /** The embedder the worker calls back into while a dense ask runs. */
  useEmbedder(option: DenseOption | undefined): void;
}

export function createEngineClient(): EngineClient {
  let embedder: DenseOption["embedder"] | undefined;
  const embed = async (call: EmbedCall) => {
    if (!embedder) throw new Error("No on-device embedder");
    return embedder.embed(call.texts, call.purpose);
  };
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL("./engine-worker.ts", import.meta.url), { type: "module", name: "remiel-engine" });
  } catch {
    worker = undefined;
  }
  if (!worker) {
    const host = createEngineHost(embed);
    return {
      call: request => host.handle(request) as never,
      useEmbedder: option => { embedder = option?.embedder; },
    };
  }
  let nextId = 0;
  const pending = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  worker.onmessage = (event: MessageEvent) => {
    const message = event.data as
      | { kind: "response"; id: number; result?: unknown; error?: string }
      | { kind: "embed"; id: number; call: EmbedCall };
    if (message.kind === "embed") {
      void embed(message.call).then(
        vectors => worker!.postMessage({ kind: "embedded", id: message.id, vectors: [...vectors] }),
        (error: unknown) => worker!.postMessage({ kind: "embedded", id: message.id, error: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }
    const entry = pending.get(message.id);
    pending.delete(message.id);
    if (message.error !== undefined) entry?.reject(new Error(message.error));
    else entry?.resolve(message.result as never);
  };
  worker.onerror = event => {
    for (const entry of pending.values()) entry.reject(new Error(event.message || "Engine worker failed"));
    pending.clear();
  };
  return {
    call: request => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: resolve as (value: never) => void, reject });
      worker!.postMessage({ kind: "request", id, request });
    }),
    useEmbedder: option => { embedder = option?.embedder; },
  };
}
