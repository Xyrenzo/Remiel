/// <reference lib="webworker" />
// Web Worker entry for the offline engine (see engine-host.ts).
import { createEngineHost } from "./engine-host.ts";
import type { EmbedCall, EngineRequest } from "./engine-host.ts";

declare const self: DedicatedWorkerGlobalScope;

let nextEmbed = 0;
const embeds = new Map<number, { resolve: (vectors: readonly Float32Array[]) => void; reject: (error: Error) => void }>();

const host = createEngineHost((call: EmbedCall) => new Promise((resolve, reject) => {
  const id = nextEmbed++;
  embeds.set(id, { resolve, reject });
  self.postMessage({ kind: "embed", id, call });
}));

// One request at a time: the engine is synchronous, and ordering keeps a region switch before an assess.
let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (event: MessageEvent) => {
  const message = event.data as
    | { kind: "request"; id: number; request: EngineRequest }
    | { kind: "embedded"; id: number; vectors?: Float32Array[]; error?: string };
  if (message.kind === "embedded") {
    const pending = embeds.get(message.id);
    embeds.delete(message.id);
    if (message.error !== undefined) pending?.reject(new Error(message.error));
    else pending?.resolve(message.vectors ?? []);
    return;
  }
  const { id, request } = message;
  queue = queue.then(() => host.handle(request)).then(
    result => self.postMessage({ kind: "response", id, result }),
    (error: unknown) => self.postMessage({ kind: "response", id, error: error instanceof Error ? error.message : String(error) }),
  );
};
