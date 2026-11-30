// Offline chat: loads one model, streams answers, keeps the history. A turn has up to two replies:
// the cited knowledge-base answer (verbatim records, trusted) and the model's own text, which the UI
// must always mark as generated and possibly wrong.
import { chatSampling, estimateTokens, fitPrompt, formatChat, sanitizeTurnText, stopStrings, systemPrompt } from "./templates.ts";
import type { ChatLanguage, ChatTurn, PromptNote } from "./templates.ts";
import { chatThreads, loadPlan, MAX_OUTPUT_TOKENS } from "./memory.ts";
import type { LoadPlan } from "./memory.ts";
import type { CatalogModel } from "./catalog.ts";
import type { DeviceInfo, KeyValue, LlmPort } from "./ports.ts";

const HISTORY_KEY = "remiel.llm.chat";
export const MAX_MESSAGES = 60;
export { MAX_OUTPUT_TOKENS };
const MAX_INPUT_CHARS = 2_000;

export interface KnowledgeNote extends PromptNote {
  /** kb:place:<id>#<field> */
  citation: string;
  /** Source links of the record, for the reader. */
  sources: string[];
}

export interface TrustedAnswer {
  text: string;
  citations: string[];
  abstained: boolean;
}

export interface Grounding {
  notes(question: string, language: ChatLanguage): Promise<KnowledgeNote[]>;
  trusted(question: string, language: ChatLanguage): Promise<TrustedAnswer>;
}

export type ChatMessage =
  | { id: string; role: "user"; text: string; at: number }
  /** Verbatim knowledge-base answer with citations. */
  | { id: string; role: "knowledge"; text: string; at: number; language: ChatLanguage; citations: string[] }
  /** Free text written by the model: unverified. */
  | {
    id: string; role: "model"; text: string; at: number; language: ChatLanguage; modelId: string; modelName: string;
    grounded: boolean; notes: KnowledgeNote[]; status: "writing" | "done" | "stopped" | "limit" | "failed";
    tokensPerSecond: number | null;
    /** Time until the first word, which is mostly reading the prompt. */
    firstTokenSeconds?: number | null;
  };

export type RuntimePhase = "unloaded" | "loading" | "ready" | "generating";

export type ChatError =
  | "runtime_unavailable" | "no_model" | "low_memory" | "too_small" | "load_failed" | "generation_failed";

export interface ChatSnapshot {
  messages: readonly ChatMessage[];
  phase: RuntimePhase;
  /** The model in memory, if any. */
  loadedId: string | null;
  busy: boolean;
  error: { code: ChatError; detail: string | null; memory?: MemoryShortfall } | null;
}

/** Why a model was not loaded: what it needs and what the phone had free. */
export interface MemoryShortfall {
  modelId: string;
  neededBytes: number;
  availableBytes: number;
}

export interface SendOptions {
  language: ChatLanguage;
  grounded: boolean;
  /** Undefined when no model is installed or selected: only the knowledge base answers. */
  model?: CatalogModel;
  /** The user has seen the low-memory warning and wants to try anyway. */
  allowLowMemory?: boolean;
}

export interface ChatOptions {
  llm: LlmPort;
  device: () => Promise<DeviceInfo>;
  storage: KeyValue;
  grounding: () => Grounding;
  now?: () => number;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Some models emit a reasoning block even when it is switched off; it is not part of the answer. */
export function visibleText(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, "")
    .replace(/<\|channel>[\s\S]*?(<channel\|>|$)/g, "")
    .replace(/^\s+/, "");
}

export function readHistory(storage: KeyValue): ChatMessage[] {
  try {
    const rows = JSON.parse(storage.getItem(HISTORY_KEY) ?? "[]") as unknown;
    if (!Array.isArray(rows)) return [];
    return (rows as ChatMessage[]).filter(row => typeof row?.id === "string" && typeof row.text === "string" &&
      (row.role === "user" || row.role === "knowledge" || (row.role === "model" && Array.isArray(row.notes))))
      // The process ended while this answer was being written.
      .map(row => row.role === "model" && row.status === "writing" ? { ...row, status: "stopped" as const } : row)
      .slice(-MAX_MESSAGES);
  } catch {
    return [];
  }
}

/**
 * Earlier turns the model sees: its own answers with their questions. Knowledge cards are left out,
 * and note numbers are removed because each question gets its own notes.
 */
export function promptTurns(messages: readonly ChatMessage[], question: string): ChatTurn[] {
  const turns: ChatTurn[] = [];
  let pending: string | null = null;
  for (const item of messages) {
    if (item.role === "user") pending = item.text;
    else if (item.role === "model" && pending !== null) {
      const text = item.text.replace(/\s?\[\d{1,2}\]/g, "").trim();
      if (text && item.status !== "failed") turns.push({ role: "user", text: pending }, { role: "assistant", text });
      pending = null;
    }
  }
  turns.push({ role: "user", text: question });
  return turns;
}

export function createChat({ llm, device, storage, grounding, now = Date.now }: ChatOptions) {
  let messages = readHistory(storage);
  let phase: RuntimePhase = "unloaded";
  let loadedId: string | null = null;
  /** How the model in memory was loaded. */
  let plan: LoadPlan | null = null;
  let busy = false;
  let error: ChatSnapshot["error"] = null;
  let sequence = 0;
  /** The request whose tokens are accepted; stale deltas are dropped. */
  let requestId = "";
  let stopRequested = false;
  let raw = "";
  const listeners = new Set<() => void>();
  let snapshot: ChatSnapshot = { messages, phase, loadedId, busy, error };

  function publish() {
    snapshot = { messages, phase, loadedId, busy, error };
    for (const listener of listeners) listener();
  }

  function persist() {
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify(messages));
    } catch {
      // Storage full or unavailable: the chat still works for this session.
    }
  }

  const nextId = () => `m${now().toString(36)}-${(++sequence).toString(36)}`;

  function append(item: ChatMessage) {
    messages = [...messages, item].slice(-MAX_MESSAGES);
    publish();
  }

  function patch(id: string, change: Partial<Extract<ChatMessage, { role: "model" }>>) {
    messages = messages.map(item => item.id === id && item.role === "model" ? { ...item, ...change } : item);
    publish();
  }

  const handles = [
    llm.addListener("llmToken", delta => {
      if (delta.requestId !== requestId) return;
      raw += delta.text;
      const last = messages.at(-1);
      if (last?.role === "model" && last.status === "writing") patch(last.id, { text: visibleText(raw) });
    }),
    llm.addListener("llmUnloaded", () => {
      loadedId = null;
      if (phase === "ready") phase = "unloaded";
      publish();
    }),
  ];
  for (const handle of handles) handle.catch(() => {});

  async function ensureLoaded(model: CatalogModel, allowLowMemory: boolean): Promise<boolean> {
    const status = await llm.status();
    if (!status.available) {
      error = { code: "runtime_unavailable", detail: status.error };
      return false;
    }
    // The native side is the authority: it releases the model when the app leaves the screen.
    if (loadedId === model.id && status.loaded === model.path && plan) return true;
    if (loadedId !== null || status.loaded !== null) {
      await llm.unload();
      loadedId = null;
      phase = "unloaded";
    }
    const info = await device();
    // Measured after the previous model was released.
    const next = loadPlan(model, info);
    if (next.verdict === "too_small" || (next.verdict === "low_memory" && !allowLowMemory)) {
      error = { code: next.verdict, detail: null,
        memory: { modelId: model.id, neededBytes: next.neededBytes, availableBytes: next.availableBytes } };
      return false;
    }
    phase = "loading";
    publish();
    try {
      await llm.load({
        path: model.path, sha256: model.sha256, nCtx: next.nCtx, nBatch: next.nBatch,
        threads: chatThreads(info.cpuCores),
      });
    } catch (cause) {
      phase = "unloaded";
      error = { code: "load_failed", detail: message(cause) };
      return false;
    }
    loadedId = model.id;
    plan = next;
    phase = "ready";
    return true;
  }

  async function generate(model: CatalogModel, question: string, history: readonly ChatMessage[],
    found: KnowledgeNote[], options: SendOptions) {
    const { nCtx, maxOutputTokens } = plan!;
    // A short context holds fewer notes: the lowest ranked ones go until the question fits with them.
    let notes = found;
    while (notes.length > 1 && estimateTokens(formatChat(model.template,
      systemPrompt(options.language, notes, options.grounded), [{ role: "user", text: question }])) >
      nCtx - maxOutputTokens - 32) notes = notes.slice(0, -1);
    const system = systemPrompt(options.language, notes, options.grounded);
    const { prompt } = fitPrompt(model.template, system, promptTurns(history, question), {
      contextTokens: nCtx, maxOutputTokens,
    });
    const id = nextId();
    requestId = id;
    raw = "";
    append({
      id, role: "model", text: "", at: now(), language: options.language, modelId: model.id, modelName: model.name,
      grounded: options.grounded, notes, status: "writing", tokensPerSecond: null,
    });
    persist();
    phase = "generating";
    publish();
    try {
      const result = await llm.complete({
        prompt, maxTokens: maxOutputTokens, stop: [...stopStrings[model.template]], requestId: id, ...chatSampling,
      });
      // The resolved text is complete; streamed deltas may still be in flight.
      const text = visibleText(result.text).trimEnd();
      const status = result.aborted || stopRequested ? "stopped" :
        !text ? "failed" : result.deltas >= maxOutputTokens ? "limit" : "done";
      patch(id, { text, status, tokensPerSecond: result.decode_tokens_per_s || null,
        firstTokenSeconds: result.ttft_ms === null ? null : result.ttft_ms / 1000 });
    } catch (cause) {
      patch(id, { text: visibleText(raw).trimEnd(), status: stopRequested ? "stopped" : "failed" });
      if (!stopRequested) error = { code: "generation_failed", detail: message(cause) };
    } finally {
      requestId = "";
      phase = loadedId === null ? "unloaded" : "ready";
    }
  }

  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    async send(input: string, options: SendOptions): Promise<void> {
      const question = sanitizeTurnText(input).trim().slice(0, MAX_INPUT_CHARS);
      if (!question || busy) return;
      busy = true;
      stopRequested = false;
      error = null;
      const history = messages;
      append({ id: nextId(), role: "user", text: question, at: now() });
      persist();
      try {
        let notes: KnowledgeNote[] = [];
        if (options.grounded) {
          const base = grounding();
          const [trusted, found] = await Promise.all([
            base.trusted(question, options.language), base.notes(question, options.language),
          ]);
          notes = found;
          if (!trusted.abstained) {
            append({
              id: nextId(), role: "knowledge", text: trusted.text, at: now(), language: options.language,
              citations: trusted.citations,
            });
          }
        }
        if (stopRequested) return;
        if (!options.model) {
          error = { code: "no_model", detail: null };
          return;
        }
        if (!await ensureLoaded(options.model, options.allowLowMemory === true) || stopRequested) return;
        await generate(options.model, question, history, notes, options);
      } catch (cause) {
        error = { code: "generation_failed", detail: message(cause) };
        if (phase !== "ready") phase = loadedId === null ? "unloaded" : "ready";
      } finally {
        busy = false;
        persist();
        publish();
      }
    },

    /** Asks the last question again, replacing what it got, for example after a memory warning. */
    async retry(options: SendOptions): Promise<void> {
      if (busy) return;
      const index = messages.findLastIndex(item => item.role === "user");
      if (index < 0) return;
      const question = messages[index]!.text;
      messages = messages.slice(0, index);
      await this.send(question, options);
    },

    /** Stops the answer being written, or keeps a pending one from starting. */
    async stop() {
      if (!busy) return;
      stopRequested = true;
      await llm.abort().catch(() => {});
    },

    clear() {
      if (busy) return;
      messages = [];
      error = null;
      persist();
      publish();
    },

    /** Frees the model's memory, for example before deleting its file. */
    async release() {
      if (busy) await this.stop();
      await llm.unload().catch(() => {});
      loadedId = null;
      phase = "unloaded";
      publish();
    },

    dispose() {
      listeners.clear();
      for (const handle of handles) void handle.then(value => value.remove()).catch(() => {});
    },
  };
}

export type Chat = ReturnType<typeof createChat>;
