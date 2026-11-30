// Chat prompt formatting and the assistant's system prompt. The on-device runtime (llama.cpp through
// llamatik) receives one raw string, so the template is built here and the PC evaluation
// (research/ai-eval/llm-chat-eval.ts) uses this same module. llamatik passes a prompt through unchanged
// only when it recognises the turn markers (Gemma, Gemma 4, ChatML, Llama 3).

export type ChatLanguage = "kk" | "ru" | "en";

export type TemplateName = "gemma4" | "gemma3" | "chatml" | "chatml-nothink" | "llama3";

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

/** A knowledge-base passage the answer may cite as [n]. */
export interface PromptNote {
  n: number;
  title: string;
  text: string;
}

/**
 * Removes turn markers and special tokens from text that goes inside a turn. The tokenizer parses
 * special tokens, so an unfiltered "<|im_end|>" in a note or a message would forge a turn.
 */
export function sanitizeTurnText(text: string): string {
  let clean = text;
  for (;;) {
    const next = clean.replace(/<\|[^<>\n]{0,40}\|?>|<[^<>\n]{0,40}\|>|<\/?(?:start_of_turn|end_of_turn|bos|eos|think|s)>/gi, "");
    if (next === clean) return clean;
    clean = next;
  }
}

const languageNames: Record<ChatLanguage, string> = {
  kk: "Kazakh (қазақ тілі, Cyrillic script)",
  ru: "Russian (русский язык)",
  en: "English",
};

/** Kept short on purpose: on a phone every prompt token costs time before the first word. */
export function systemPrompt(language: ChatLanguage, notes: readonly PromptNote[] = [], grounded = false): string {
  const lines = [
    "You are Remiel, a helpful offline assistant for travellers in the Mangystau region of Kazakhstan.",
    "You run on a phone without internet. You cannot see the weather, road conditions, opening hours, prices, the time or the user's position.",
    "Rules:",
    `- Answer only in ${languageNames[language]}.`,
    "- Be concrete and brief: at most 150 words. Short lists are fine.",
    "- Help with general questions: driving, packing, safety, everyday topics.",
    "- Never invent specific facts. If you do not know a distance, height, phone number, price, schedule or a detail about a place, say that you do not know it.",
    // The only safety facts in the prompt: small models otherwise stop at "call 112", even without signal.
    "- If someone is stranded or in danger, give practical steps first: stay with the vehicle, keep in the shade, drink water, make yourself visible. Also say to call 112 and to use this app's SOS screen as soon as there is any signal.",
  ];
  if (grounded && notes.length) {
    lines.push(
      "- Below are notes from the app's offline knowledge base. For facts about places use only these notes and mark each fact with its note number, like [1].",
      "- If the notes do not contain the answer, say that the offline knowledge base does not have it. Do not guess.",
      "Notes:",
      ...notes.map(note => `[${note.n}] ${sanitizeTurnText(note.title)}: ${sanitizeTurnText(note.text)}`),
    );
  } else if (grounded) {
    lines.push("- The offline knowledge base has no entry for this question. If it asks for a fact about a place, say that you have no verified information.");
  }
  return lines.join("\n");
}

type Formatter = (system: string, turns: readonly ChatTurn[]) => string;

const chatml = (assistantPrefix: string): Formatter => (system, turns) => [
  `<|im_start|>system\n${system}<|im_end|>\n`,
  ...turns.map(turn => `<|im_start|>${turn.role}\n${turn.text}<|im_end|>\n`),
  `<|im_start|>assistant\n${assistantPrefix}`,
].join("");

const formatters: Record<TemplateName, Formatter> = {
  // The tokenizer adds BOS itself (llama.cpp add_special), so no template writes it.
  gemma4: (system, turns) => [
    `<|turn>system\n${system}<turn|>\n`,
    ...turns.map(turn => `<|turn>${turn.role === "user" ? "user" : "model"}\n${turn.text}<turn|>\n`),
    "<|turn>model\n",
  ].join(""),
  // Gemma 3 and 3n have no system role: the instructions open the first user turn.
  gemma3: (system, turns) => [
    ...turns.map((turn, index) => `<start_of_turn>${turn.role === "user" ? "user" : "model"}\n${
      index === 0 ? `${system}\n\n` : ""}${turn.text}<end_of_turn>\n`),
    "<start_of_turn>model\n",
  ].join(""),
  chatml: chatml(""),
  // Qwen3 and Qwen3.5: an empty thinking block switches reasoning off.
  "chatml-nothink": chatml("<think>\n\n</think>\n\n"),
  llama3: (system, turns) => [
    `<|start_header_id|>system<|end_header_id|>\n\n${system}<|eot_id|>`,
    ...turns.map(turn => `<|start_header_id|>${turn.role}<|end_header_id|>\n\n${turn.text}<|eot_id|>`),
    "<|start_header_id|>assistant<|end_header_id|>\n\n",
  ].join(""),
};

export const stopStrings: Record<TemplateName, readonly string[]> = {
  gemma4: ["<turn|>", "<|turn>"],
  gemma3: ["<end_of_turn>", "<start_of_turn>"],
  chatml: ["<|im_end|>", "<|im_start|>"],
  "chatml-nothink": ["<|im_end|>", "<|im_start|>"],
  llama3: ["<|eot_id|>", "<|start_header_id|>"],
};

/**
 * Sampling used by the app and by the PC evaluation. llamatik adds a fixed presence penalty of 0.10
 * over the whole context, so the evaluation sets the same.
 */
export const chatSampling = { temperature: 0.3, topK: 40, topP: 0.9, repeatPenalty: 1.05 } as const;

export function isTemplateName(value: unknown): value is TemplateName {
  return typeof value === "string" && Object.hasOwn(formatters, value);
}

/** Best guess for an imported file; the user can change it. */
export function guessTemplate(fileName: string): TemplateName {
  const name = fileName.toLowerCase();
  if (/gemma[-_]?4/.test(name)) return "gemma4";
  if (name.includes("gemma")) return "gemma3";
  if (/qwen[-_]?3/.test(name)) return "chatml-nothink";
  if (/llama[-_]?3/.test(name)) return "llama3";
  return "chatml";
}

/** Turns must start with the user and end with the user's new message. */
export function formatChat(template: TemplateName, system: string, turns: readonly ChatTurn[]): string {
  if (turns[0]?.role !== "user" || turns.at(-1)?.role !== "user") throw new Error("A chat prompt starts and ends with a user turn");
  return formatters[template](system, turns.map(turn => ({ role: turn.role, text: sanitizeTurnText(turn.text).trim() })));
}

/**
 * Upper-leaning token estimate without a tokenizer. Cyrillic and especially Kazakh text splits into
 * more tokens per character than English.
 */
export function estimateTokens(text: string): number {
  let cost = 0;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    cost += code < 0x80 ? 0.3 : code >= 0x400 && code < 0x530 ? 0.5 : 1;
  }
  return Math.ceil(cost);
}

export interface PromptBudget {
  contextTokens: number;
  maxOutputTokens: number;
}

/**
 * Drops the oldest exchanges until the prompt fits. llama.cpp would otherwise cut the start of the
 * prompt, which is where the rules are.
 */
export function fitPrompt(
  template: TemplateName, system: string, turns: readonly ChatTurn[], budget: PromptBudget,
): { prompt: string; droppedTurns: number } {
  const room = budget.contextTokens - budget.maxOutputTokens - 32;
  let start = 0;
  for (;;) {
    const prompt = formatChat(template, system, turns.slice(start));
    if (estimateTokens(prompt) <= room) return { prompt, droppedTurns: start };
    let next = start + 1;
    while (next < turns.length && turns[next]!.role !== "user") next++;
    if (next >= turns.length) {
      // Only the new message is left: shorten it rather than lose the rules.
      const last = turns.at(-1)!;
      let text = last.text;
      let shortened = formatChat(template, system, [{ role: "user", text }]);
      while (estimateTokens(shortened) > room && text.length > 1) {
        text = text.slice(0, Math.floor(text.length * 0.8));
        shortened = formatChat(template, system, [{ role: "user", text }]);
      }
      if (estimateTokens(shortened) > room) throw new Error("The instructions do not fit the context window");
      return { prompt: shortened, droppedTurns: turns.length - 1 };
    }
    start = next;
  }
}
