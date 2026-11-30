import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chatCatalog } from "./catalog.ts";
import { chatThreads, loadPlan, MAX_OUTPUT_TOKENS, recommendModel, smallerModel } from "./memory.ts";

const byTier = (tier: string) => chatCatalog.find(model => model.tier === tier)!;
const full = byTier("default");
const light = byTier("light");
const mini = byTier("mini");

/** The traveller's phone from the report of 30.11: 3.8 GB RAM, about 1.15 GB available. */
const smallPhone = { totalRamBytes: 3.906e9, availRamBytes: 1.18e9, lowMemory: false };
const midPhone = { totalRamBytes: 5.8e9, availRamBytes: 2.4e9, lowMemory: false };
const bigPhone = { totalRamBytes: 7.9e9, availRamBytes: 4.2e9, lowMemory: false };

describe("memory guard", () => {
  test("on a 3-4 GB phone the mini model fits and the light model is reported as too slow", () => {
    assert.equal(loadPlan(mini, smallPhone).verdict, "ok");
    const plan = loadPlan(light, smallPhone);
    assert.equal(plan.verdict, "low_memory");
    assert.ok(plan.neededBytes > smallPhone.availRamBytes * 1.1);
    assert.equal(loadPlan(full, smallPhone).verdict, "too_small");
    assert.equal(recommendModel(chatCatalog, smallPhone)!.id, mini.id);
  });

  test("a low-memory phone loads with a short context, a small batch and a shorter answer", () => {
    const plan = loadPlan(mini, smallPhone);
    assert.deepEqual([plan.nCtx, plan.nBatch, plan.maxOutputTokens], [1024, 64, 256]);
  });

  test("a larger phone keeps the model's context", () => {
    const plan = loadPlan(full, bigPhone);
    assert.deepEqual([plan.nCtx, plan.nBatch, plan.maxOutputTokens, plan.verdict],
      [full.contextTokens, 128, MAX_OUTPUT_TOKENS, "ok"]);
  });

  test("the estimate matches what the 3.8 GB phone used for the mini model", () => {
    // Measured after an answer at context 1024, batch 64: about 0.95-1.05 GB.
    const { neededBytes } = loadPlan(mini, smallPhone);
    assert.ok(neededBytes > 0.95e9 && neededBytes < 1.15e9, String(neededBytes));
  });

  test("the most capable tier that fits is recommended", () => {
    assert.equal(recommendModel(chatCatalog, midPhone)!.id, light.id);
    assert.equal(recommendModel(chatCatalog, bigPhone)!.id, full.id);
  });

  test("when nothing fits, the smallest model is still the suggestion", () => {
    assert.equal(recommendModel(chatCatalog, { ...smallPhone, availRamBytes: 0.3e9 })!.id, mini.id);
    assert.equal(recommendModel(chatCatalog, { ...smallPhone, totalRamBytes: 1.9e9 }), null);
  });

  test("the system's low-memory flag is a warning even when the numbers fit", () => {
    assert.equal(loadPlan(full, { ...bigPhone, lowMemory: true }).verdict, "low_memory");
  });

  test("a refused model is answered with a smaller one, preferring one that fits", () => {
    assert.equal(smallerModel(light, chatCatalog, smallPhone)!.id, mini.id);
    assert.equal(smallerModel(full, chatCatalog, bigPhone)!.id, light.id);
    assert.equal(smallerModel(mini, chatCatalog, smallPhone), null);
    assert.equal(smallerModel(light, chatCatalog, smallPhone, () => false), null);
  });
});

describe("thread choice", () => {
  test("half of the cores, between two and four", () => {
    assert.deepEqual([2, 4, 6, 8, 12].map(chatThreads), [2, 2, 3, 4, 4]);
  });
});
