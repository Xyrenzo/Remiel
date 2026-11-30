// Optional online rephrasing of a finished offline answer (@remiel/ai/online-llm), with the traveller's
// own Anthropic key. The offline answer is computed first and stays the fallback and the record.
import { rephraseOnline } from "@remiel/ai/online-llm";
import type { OnlineFetch, OnlineResult } from "@remiel/ai/online-llm";
import type { AskAnswer, AskKbPlace } from "@remiel/ai";
import rootFeatures from "../../../../config/features.json" with { type: "json" };
import appFeatures from "../../features.app.json" with { type: "json" };

export const ONLINE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"] as const;
export type OnlineModel = (typeof ONLINE_MODELS)[number];

/**
 * The `ai.online` flag of this app build. config/features.json keeps it off for the competition tools;
 * apps/mobile/features.app.json may offer it in the app, where it still stays off until the traveller
 * switches it on and enters a key.
 */
export const onlineAvailable: boolean =
  (appFeatures as { "ai.online"?: boolean })["ai.online"] ?? (rootFeatures as { "ai.online"?: boolean })["ai.online"] === true;

/** Where the key lives. `protected` is true for the Android Keystore store. */
export interface KeyStorePort {
  protected: boolean;
  read(): Promise<string | null>;
  save(value: string): Promise<void>;
  remove(): Promise<void>;
}

const WEB_KEY = "remiel.online.key";

/** Browser builds only: web storage is not encrypted, and the screen says so. */
export const webKeyStore: KeyStorePort = {
  protected: false,
  async read() {
    try {
      return window.localStorage.getItem(WEB_KEY);
    } catch {
      return null;
    }
  },
  async save(value) {
    window.localStorage.setItem(WEB_KEY, value);
  },
  async remove() {
    window.localStorage.removeItem(WEB_KEY);
  },
};

/** The last four characters, so the traveller can tell keys apart without showing them. */
export function maskKey(key: string): string {
  return `••••${key.slice(-4)}`;
}

/** Printable ASCII without spaces, the only shape an API key can have. */
export function validKey(value: string): boolean {
  return /^[\x21-\x7e]{20,400}$/.test(value);
}

export interface OnlineEvidence {
  offline: AskAnswer;
  calculations: { ref: string; values: Record<string, unknown> }[];
}

export function rephrase(
  question: string, evidence: OnlineEvidence, places: readonly AskKbPlace[],
  options: { apiKey: string | null; model: string; online: boolean; signal: AbortSignal; fetch: OnlineFetch },
): Promise<OnlineResult> {
  return rephraseOnline(
    { question, offline: evidence.offline, places, calculations: evidence.calculations },
    { enabled: onlineAvailable, ...options },
  );
}
