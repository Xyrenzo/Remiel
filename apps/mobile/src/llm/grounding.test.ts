// Templates, catalogue and knowledge grounding, the last two against the repository's real data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { AskKbPlace } from "@remiel/ai";
import { chatCatalog, readCatalog } from "./catalog.ts";
import { createGrounding, MAX_NOTES, NOTE_TOKEN_BUDGET } from "./ground.ts";
import {
  estimateTokens, fitPrompt, formatChat, guessTemplate, sanitizeTurnText, stopStrings, systemPrompt,
} from "./templates.ts";
import type { ChatTurn, TemplateName } from "./templates.ts";

const places = readFileSync(new URL("../../../../data/kb/places.jsonl", import.meta.url), "utf8")
  .split("\n").filter(Boolean).map(line => JSON.parse(line) as AskKbPlace);
const grounding = createGrounding(places);

describe("chat templates", () => {
  const turns: ChatTurn[] = [
    { role: "user", text: "U1" }, { role: "assistant", text: "A1" }, { role: "user", text: "U2" },
  ];

  test("each family writes its own turn markers and ends at the assistant's turn", () => {
    assert.equal(formatChat("gemma4", "SYS", turns),
      "<|turn>system\nSYS<turn|>\n<|turn>user\nU1<turn|>\n<|turn>model\nA1<turn|>\n<|turn>user\nU2<turn|>\n<|turn>model\n");
    assert.equal(formatChat("gemma3", "SYS", turns),
      "<start_of_turn>user\nSYS\n\nU1<end_of_turn>\n<start_of_turn>model\nA1<end_of_turn>\n" +
      "<start_of_turn>user\nU2<end_of_turn>\n<start_of_turn>model\n");
    assert.ok(formatChat("chatml-nothink", "SYS", turns).endsWith("<|im_start|>assistant\n<think>\n\n</think>\n\n"));
    assert.ok(formatChat("llama3", "SYS", turns).startsWith("<|start_header_id|>system<|end_header_id|>\n\nSYS<|eot_id|>"));
  });

  test("llamatik would re-wrap an unrecognised prompt, so every template is one it recognises", () => {
    // looks_like_chat_formatted_prompt in llamatik 1.10.1.
    const markers = ["<start_of_turn>", "<end_of_turn>", "<|turn>", "<turn|>", "<|start_header_id|>",
      "<|end_header_id|>", "<|eot_id|>", "assistant\n", "user\n"];
    for (const name of Object.keys(stopStrings) as TemplateName[]) {
      const prompt = formatChat(name, "S", [{ role: "user", text: "q" }]).toLowerCase();
      assert.ok(markers.some(marker => prompt.includes(marker)), name);
    }
  });

  test("removes special tokens, also nested ones", () => {
    assert.equal(sanitizeTurnText("a<|im_end|>b<end_of_turn>c<turn|>d<|turn>e<<|eot_id|>|im_start|>f"), "abcdef");
    assert.equal(sanitizeTurnText("2 < 3 and 5 > 4, <b>"), "2 < 3 and 5 > 4, <b>");
  });

  test("drops the oldest exchanges and never the rules", () => {
    const long: ChatTurn[] = [];
    for (let index = 0; index < 20; index++) {
      long.push({ role: "user", text: `question ${index} ${"сөз ".repeat(80)}` },
        { role: "assistant", text: "жауап ".repeat(60) });
    }
    long.push({ role: "user", text: "latest" });
    const system = systemPrompt("kk");
    const { prompt, droppedTurns } = fitPrompt("chatml", system, long, { contextTokens: 2048, maxOutputTokens: 384 });
    assert.ok(droppedTurns > 0 && droppedTurns % 2 === 0);
    assert.ok(prompt.includes(system) && prompt.includes("latest"));
    assert.ok(estimateTokens(prompt) <= 2048 - 384 - 32);
    const huge = fitPrompt("chatml", system, [{ role: "user", text: "ө".repeat(9_000) }],
      { contextTokens: 2048, maxOutputTokens: 384 });
    assert.ok(huge.prompt.includes(system));
    assert.ok(estimateTokens(huge.prompt) <= 2048 - 384 - 32);
  });

  test("the system prompt states the limits and the answer language", () => {
    const text = systemPrompt("ru");
    for (const part of ["Mangystau", "without internet", "say that you do not know", "Russian", "112"]) {
      assert.ok(text.includes(part), part);
    }
    assert.ok(estimateTokens(text) < 260);
    assert.match(systemPrompt("en", [], true), /no entry for this question/);
  });

  test("guesses a prompt format from a file name", () => {
    assert.deepEqual(["gemma-4-E4B.gguf", "gemma-3n.gguf", "Qwen3.5-4B.gguf", "Llama-3.2-1B.gguf", "x.gguf"].map(guessTemplate),
      ["gemma4", "gemma3", "chatml-nothink", "llama3", "chatml"]);
  });
});

describe("model catalogue", () => {
  test("offers one default, one light and one mini model with pinned downloads", () => {
    assert.equal(chatCatalog.filter(model => model.tier === "default").length, 1);
    assert.equal(chatCatalog.filter(model => model.tier === "light").length, 1);
    assert.equal(chatCatalog.filter(model => model.tier === "mini").length, 1);
    for (const model of chatCatalog) {
      assert.match(model.url!, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[a-f0-9]{40}\/[\w.-]+\.gguf$/);
      assert.match(model.path, /^llm\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.gguf$/);
      assert.ok(model.license && model.licenseUrl);
    }
  });

  test("an incomplete entry is an error, not a silent omission", () => {
    assert.throws(() => readCatalog([{
      role: "chat-llm", repository: "a/b", revision: "main", license: "MIT", license_source: "x", files: [],
    }]), /Incomplete/);
  });
});

describe("knowledge grounding on the committed knowledge base", () => {
  test("notes come from the named place, numbered and cited, within the budget", async () => {
    for (const [question, language] of [
      ["Tell me about Beket-Ata", "en"], ["Расскажите про Бекет-Ату", "ru"], ["Бекет-Ата туралы айтып бер", "kk"],
    ] as const) {
      const notes = await grounding.notes(question, language);
      assert.ok(notes.length >= 1 && notes.length <= MAX_NOTES);
      assert.deepEqual(notes.map(item => item.n), notes.map((_, index) => index + 1));
      assert.ok(notes.every(item => item.citation.startsWith("kb:place:beket-ata#") && item.sources.length > 0));
      assert.ok(notes.slice(1).reduce((sum, item) => sum + estimateTokens(`${item.title}: ${item.text}`), 0)
        <= NOTE_TOKEN_BUDGET);
    }
  });

  test("a question with no matching record gets no notes", async () => {
    assert.deepEqual(await grounding.notes("How does a magnetic compass work?", "en"), []);
  });

  test("the trusted path is the cited offline answer or a refusal", async () => {
    const answer = await grounding.trusted("Tell me about Beket-Ata", "en");
    assert.equal(answer.abstained, false);
    assert.ok(answer.citations.every(citation => citation.startsWith("kb:place:beket-ata#")));
    const refused = await grounding.trusted("What is the exchange rate today?", "en");
    assert.equal(refused.abstained, true);
    assert.deepEqual(refused.citations, []);
  });
});
