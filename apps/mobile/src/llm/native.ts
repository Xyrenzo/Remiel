// Wires the manager and the chat to the Android plugins. One instance lives as long as the app, so a
// download or an answer keeps its state while the user is on another screen.
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { AskKbPlace } from "@remiel/ai";
import { chatCatalog } from "./catalog.ts";
import { createChat } from "./chat.ts";
import type { Chat, Grounding } from "./chat.ts";
import { createGrounding } from "./ground.ts";
import { createModelManager } from "./manager.ts";
import type { ModelManager } from "./manager.ts";
import type { KeyValue, LlmPort, ModelStorePort } from "./ports.ts";

export interface OfflineLlm {
  /** Null in a browser build: models run only in the Android app. */
  manager: ModelManager | null;
  chat: Chat;
  /** Re-reads downloads and memory state; call when the screen opens or returns to the foreground. */
  refresh(): Promise<void>;
  preferences: {
    modelId(): string | null;
    setModelId(id: string): void;
    grounded(): boolean;
    setGrounded(value: boolean): void;
  };
}

export interface OfflineLlmSources {
  places: () => readonly AskKbPlace[];
  /** The app's cited assistant (with calculations). Without it, the built-in `ask` run answers. */
  trusted?: Grounding["trusted"];
}

const MODEL_KEY = "remiel.llm.model";
const GROUND_KEY = "remiel.llm.grounded";

function safeStorage(): KeyValue {
  const memory = new Map<string, string>();
  return {
    getItem(key) {
      try { return window.localStorage.getItem(key); } catch { return memory.get(key) ?? null; }
    },
    setItem(key, value) {
      try { window.localStorage.setItem(key, value); } catch { memory.set(key, value); }
    },
  };
}

const noRuntime: LlmPort = {
  status: async () => ({ available: false, loaded: null, error: "Models run only in the Android app" }),
  load: async () => { throw new Error("Models run only in the Android app"); },
  complete: async () => { throw new Error("Models run only in the Android app"); },
  abort: async () => {},
  unload: async () => {},
  addListener: async () => ({ remove() {} }),
};

let instance: OfflineLlm | undefined;
let sources: OfflineLlmSources;

export function offlineLlm(next: OfflineLlmSources): OfflineLlm {
  sources = next;
  if (instance) return instance;
  const native = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("ModelStore") &&
    Capacitor.isPluginAvailable("LlmRuntime");
  const storage = safeStorage();
  const store = native ? registerPlugin<ModelStorePort>("ModelStore") : null;
  const llm = native ? registerPlugin<LlmPort>("LlmRuntime") : noRuntime;
  const manager = store ? createModelManager({ store, catalog: chatCatalog, storage }) : null;

  let grounding: { places: readonly AskKbPlace[]; trusted: Grounding["trusted"] | undefined; value: Grounding } | undefined;
  const chat = createChat({
    llm, storage,
    device: () => {
      if (!store) throw new Error("Models run only in the Android app");
      return store.deviceInfo();
    },
    grounding: () => {
      const places = sources.places();
      if (grounding?.places !== places || grounding.trusted !== sources.trusted) {
        grounding = { places, trusted: sources.trusted, value: createGrounding(places, { trusted: sources.trusted }) };
      }
      return grounding.value;
    },
  });

  instance = {
    manager,
    chat,
    async refresh() {
      await manager?.refresh();
    },
    preferences: {
      modelId: () => storage.getItem(MODEL_KEY),
      setModelId: id => storage.setItem(MODEL_KEY, id),
      grounded: () => storage.getItem(GROUND_KEY) !== "false",
      setGrounded: value => storage.setItem(GROUND_KEY, String(value)),
    },
  };
  return instance;
}
