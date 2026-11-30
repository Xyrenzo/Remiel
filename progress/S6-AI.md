# S6-AI — progress

## Round 6, 2026-11-30 (branch `agent/S6-AI-6`, from master `b98a2ce`; master `212b19d` merged at `c003e59`): route questions

### Current task
Done (30.11 ~20:10). Three route bugs fixed. Awaiting orchestrator merge. Not pushed.

### Changed files
- `packages/ai/src/route-ends.ts` (new): origin and destination of a route question.
- `packages/ai/src/{index.ts,gazetteer.ts,templates.ts,evidence.ts,types.ts,online-llm.ts,online-grounding.ts,online-llm.test.ts}`, `packages/ai/README.md`.
- `apps/cli/src/ask.ts`, `apps/cli/test/route-questions.test.ts` (new, 10 tests, kk/ru/en).
- `assess` code and `packages/core` are untouched; contracts unchanged.

### Decisions
- Cause of bug 1: the by-ear step ran only when no name was found as written, so the one linked place (the start) became the destination. Cause of bug 2: the gazetteer's `context.node` fallback was used as a destination.
- `route_howto` and `sunset_eta` now resolve both ends from the text: ru/en prepositions, kk case endings and `дейін` / `бастап`, the dash or "between X and Y" pair, else the last place. By-ear (same strict rules) runs per slot and on leftover words.
- Refuse on: two destinations, "or", via/through, an unknown start, a capitalized unknown destination, "between" with one known name. A lowercase unknown word after "from" blocks only when another end is named ("пароль от вайфая" is not a start).
- A named start replaces `context.node`. A named destination replaces a preset `context.target` only if it is marked as destination (to / до / в / dative); a target within 3 km (straight line) of that place is kept. This matters on the phone, which always sends the trip's end as target: before this change the text was ignored there.
- `context.node` is never a destination; equal ends or a route that rounds to 0 km are refused with new wording "destination missing" (`missing` keys unchanged).
- Answers start with "Start → Destination." (dictionary forms: no rule-based declension of KB names). Drives of 60 min or more also show hours; `from_place_id`, `to_place_id`, `from_name`, `to_name`, `drive_h`, `drive_h_min` are in the calc record, so every figure is backed by the citation. A node without a landmark or settlement shows as "your position" / "the set destination"; if neither end has a name, there is no title.
- Privacy: the app and README promise that position and route are not sent online. The online step now sends route sentences without the title and restores it on the device (test added).
- "From A to B and on to C, how long?" is no longer split at "and"; it is refused as two destinations.
- New kk strings (destination wording, "your position", "set destination", hours) are machine-written, not reviewed.

### Test results (final code unless noted)
- `npm run typecheck` exit 0; `@remiel/ai` 63/63; `@remiel/cli` 17/17; `@remiel/mobile` 102/102; `node --test --test-concurrency=1 "tests/**/*.test.ts"` 61/61, 0 todo.
- `python tools/eval/evaluate.py --split <s> --cli '["node","apps/cli/src/main.ts"]' --region-graph <frozen graph, git show d4b7559:data/geo/roads.geojson.gz>`; keyword = `--lexical`; models = `REMIEL_MODELS_DIR=C:\Users\kwezz\.t3\projects\remiel\.cache\models`. Train/val at `c003e59`.

| ask (+1 / 0 / -2) kk, ru, en | keyword | models |
|---|---|---|
| train (30 each) | 29/1/0, 29/1/0, 30/0/0 | same |
| val, development (27 each) | 27/0/0 x3 | same (dense falls back: index does not match val's frozen KB) |
| val with `--kb data/kb/places.jsonl` | - | 27/0/0 x3, 0 dense fallbacks |
| **test, held-out (21 each), one run** | not run | **15/6/0, 13/8/0, 15/6/0** (43/63), 0 dense fallbacks |

- Test: run once at `c003e59`; only the totals, refusal P/R .375/1.0, citation validity 1.0 and the fallback count were read. Questions, gold, report and log were not opened. Same totals as SEARCH's models run. Later commits change only the online module (not imported by the CLI), README and this file.
- Citation validity 1.0 everywhere; refusal P/R train .92/1.0, val 1.0/1.0. `assess` train and val: all F1 1.0, segments 122/122 and 76/76.
- Self-written dev sets (stub calculator, final code): dev 58/63/0 keyword, 99/22/0 BGE-M3; describe-dev 95/1/0; attr-dev 86/0/0 (same as earlier rounds).
- Default graph: "из Актау в Бочиру сколько ехать" from node 304202437 -> "Актау → Бозжыра. Длина маршрута — 273.5 км, время в пути — 351 мин (около 5 ч 51 мин)." (was 120.4 km, a route to Aktau).

### Unfinished actions
- Not checked on a phone; APK and release image not rebuilt.

### Open issues
- A lowercase unknown town is not detected. With a preset target, "сколько ехать до алматы" answers for the target (the title names it). "сколько до алматы, мы возле бозжыры" answers a route to Bozzhyra. Both seen on the final code; capitalized "Алматы" is refused.
- "из Актоу в Бозжыру" is refused: 5 letters are below the by-ear minimum.
- Not recognised as route questions (refused): "сколько километров от X до Y", "distance from X to Y". Intent lexicon not changed.
- Routes with a waypoint or two legs are refused.
- `nearest_*` still starts at `context.node`, even if the text says "from X".

### Next step
Orchestrator merges `agent/S6-AI-6`; REL rebuilds the image; MOBILE rebuilds the APK.

### Blockers
None.

### CONTRACT_REQUEST
- DATA-KB: add the new machine-written strings (destination wording, route-title placeholders, hours wording in `packages/ai/src/templates.ts`) to the l10n review export.

---

## Round 4, 2026-11-30 (branch `agent/S6-AI-5`; includes `agent/S6-AI-4`; master 535b569 merged): val zeros, held-out test, online phrasing

### Current task
Done. Awaiting orchestrator merge. **Not covered:** the 09:40 clarification in `docs/user_feedback_2026-11-30.md` point 9 makes a downloadable on-device LLM with free offline prompts the key AI requirement. This round only adds the optional online extra; `ai.llm` is unchanged.

### Changed files
- Part A (rounds 4 and 4-resume): `packages/ai/src/{describe.ts,gazetteer.ts,index.ts,intent.ts}`, `attributes.test.ts` (new), `research/ai-eval/heldout/attr-dev.json` (new, self-written).
- Part B: `packages/ai/src/{online-llm.ts,online-grounding.ts,online-llm.test.ts}` (new), `packages/ai/package.json` (export `./online-llm`), `packages/ai/README.md` (new, Russian, MOBILE-UX integration).
- Nothing outside `packages/ai`, `research/ai-eval` and this file; `apps/mobile/src`, CLI, core and config are untouched.

### Decisions
- Val is a development set since `tools/eval/results/val_kb_diagnosis.md`; its questions drove the round-4 rules, so val numbers do not estimate generalisation.
- Attribute questions (shape, landform, coast, elevation, series members) are answered only if the linked description states that attribute; region names yield to a more specific place; common-word brands need a business word; sea-level height is not a route.
- Fixed a wrong-answer path found by the new tests: an OSM record branded "Hotel" made "what is a hotel?" cite a random guest house. Category-only brands are no longer aliases ("Silk Road" / "Жібек жолы" now needs a business word). Side effect: "Tell me about the Teniz hotel" abstains (it used to cite Teniz plus the "Hotel" record).
- Online phrasing is a separate entry point; `index.ts` and the CLI do not import it (tested). Raw `fetch`, no SDK, because the task asks for an injected transport. Default `claude-haiku-5-5`.
- API shape checked 30.11 against platform.claude.com (messages/create, structured outputs, versioning) and the bundled claude-api reference: `anthropic-version: 2026-10-21`, `output_config.format`, no sampling parameters. Browser header `anthropic-dangerous-direct-browser-access` confirmed in the TypeScript SDK source.
- No server-side `fallbacks`: Haiku 5.5 has none, and the offline answer is the fallback for any refusal.
- A returned citation id proves nothing, so the text is checked: each sentence uses words and numbers of one evidence clause, nothing is dropped; negations, clauses with 2+ numbers, calculations, estimates and every field except `description`/`heritage` are verbatim. Self-review found and fixed a hole (an affirmative "The road is open" built from the words of a "not verified" caveat passed the first version).
- Known limit: swapping which noun a word describes inside one clause passes. Kazakh negation detection is a suffix heuristic.
- Honesty: **no request was ever sent to the live API** (no key used). Acceptance rate, phone latency and Kazakh quality are unmeasured.

### Test results (30.11 ~10:15, HEAD 48b92de = final code + master 535b569)
- `npm run typecheck` exit 0; `@remiel/ai` 43/43; `@remiel/cli` 7/7.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"`: 61/61, 0 todo. `tests/isolation/features.test.ts` 2/2 (with models too, at 50221e9).
- `REMIEL_MODELS_DIR=C:\Users\kwezz\.t3\projects\remiel\.cache\models` for dense; command `python tools/eval/evaluate.py --split <s> --cli '["node","apps/cli/src/main.ts"]' --region-graph <graph>`.

| ask (+1 / 0 / -2) | keyword kk, ru, en | BGE-M3 kk, ru, en | refusal P / R (kw; dense) |
|---|---|---|---|
| train (30 each) | 29/1/0, 29/1/0, 30/0/0 | same | .92/1.0; same |
| val, development (27 each) | 27/0/0 x3 | same | 1.0/1.0; same |
| **test, held-out (21 each)** | **15/6/0, 11/10/0, 15/6/0** (41/63) | **15/6/0, 13/8/0, 15/6/0** (43/63) | .353/1.0; .375/1.0 |

- Citation validity 1.0 everywhere. `assess` on train and val: all F1 1.0, segments 122/122 and 76/76. `test` has no assess labels.
- Test: run once per mode after the last code change, on the frozen KB and the frozen graph (`d4b7559:data/geo/roads.geojson.gz`, sha256 d3c934d8... = `test_freeze.json`). Only the printed totals were read; questions, gold, reports and logs were not opened; no code changed afterwards.
- **Val 81/81 against test 41-43/63: the val gain did not carry over fully.** Refusal precision on test shows about two thirds of refusals are unnecessary. There is no earlier test baseline, so round 4's own effect on test is unknown.
- Self-written sets (+1/0/-2, keyword | BGE-M3): dev 58/63/0 | 99/22/0; test 40/42/0 | 68/14/0; describe-dev 95/1/0 | same; describe-test 71/1/0 | same; attr-dev 86/0/0 | same.
- Online check on the real KB: copying the evidence passes for every usable description (861 texts). Rephrasable `description`: en 256/287, ru 258/287, kk 192/287.

### Unfinished actions
- Release image not rebuilt from this branch (REL).
- Online path not exercised with a real key or on the phone.
- On-device downloadable LLM (feedback point 9): not started in this stream round.
- Known, not fixed: transliteration folds "киім" into "кім" (see round 3).

### Next step
Orchestrator merges `agent/S6-AI-5`, assigns the on-device LLM requirement, and hands `packages/ai/README.md` to MOBILE-UX. With a user key on the phone: record `source` / `reason` / `check` over a few questions per language.

### Blockers
None.

### CONTRACT_REQUEST
- S0/contracts + orchestrator: add feature flag `ai.online`, default `false`, in one change: `FeatureFlags` and `DEFAULT_FEATURES` in `packages/contracts/src/features.ts` **and** `"ai.online": false` in `config/features.json` (CORE's `resolveFeatures` warns on keys it does not know). The CLI must ignore it. MOBILE-UX passes `enabled = flag && user switch`.
- MOBILE-UX: integrate per `packages/ai/README.md` (`askOffline` has to expose `answers[0]`, `calc` and `places`; Settings: switch off by default, masked key stored on the device only).
- DATA-KB (still open from round 3): add `credentials`, `personal_data`, `road_conditions` to the l10n export.

---

## Round 3, 2026-11-30 (branch `agent/S6-AI-3`, master fbf337a merged): QA todos, CORE requests, description questions

### Current task
Done. Awaiting orchestrator merge.

### Changed files
- `packages/contracts/src/ai-runtime.ts` (S6-owned): `AiKbIntent` gains `credentials`, `personal_data`, `road_conditions`.
- `packages/ai/src/`: `intent.ts`, `index.ts`, `templates.ts`, `describe.ts`, `gazetteer.ts`, `unavailable.test.ts` (new).
- `apps/cli/src/ask.ts`, `apps/cli/test/cli.test.ts`, `apps/cli/README.md` (CORE files, edits allowed by the orchestrator).
- `docs/adr/ADR-006-offline-ai-architecture.md`, `docs/architecture.md`: e5 has no calibrated gate; Android dense intent is off.
- `tests/contract/cli_contract.test.ts`: three `todo` flags removed, bodies dedented; assertions unchanged.
- `research/ai-eval/heldout/describe-{dev,test}.json` (new), `research/ai-eval/README.md`.

### Decisions
- The three new intents are never answered, even with a linked or ambiguous place; the refusal names them (kk/ru/en, machine-written, not native-reviewed). Credential phrases moved out of `private_contacts`.
- A refusal no longer names a place taken from an unaccepted retrieval hit (the mud question used to name a fire station).
- `access` facet: a road-surface or road-condition question is not answered by an access note about something else (Ustyurt `access` is the office town).
- Description: more topic-free request words and whole request phrases are accepted. Guards: "where"/"location" needs a location stated in the description; reserve/museum/viewpoint/town nouns must occur in the linked record; counting words need a population question and a population figure. The old vocabulary accidentally contained "где" (split from "где-то").
- kNN may not turn a "tell me about X" request with a linked place into a calculation (describe-dev showed such a -2).
- Gazetteer: a short last word of a multi-word name takes case endings (Бекет-Атаның, Шопан-Ате); a derived short alias that is only a case form of a primary name is dropped ("бозжыры", cut from the viewpoint name, made most "Бозжыр*" forms ambiguous).
- No prototype edits, so `intent-vectors.json` is unchanged.
- Honesty: the new sets are agent-written. Val questions, gold, failure lists and QA val review files were not opened; one val run on final code, only aggregates and per-category totals read; no code change after it.

### Test results (30.11; code at 2ae57bd)
- `npm run typecheck`: exit 0. `@remiel/ai` 20/20, `@remiel/cli` 7/7, `@remiel/mobile` 30/30.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"`: 61 tests, 61 pass, 0 fail, 0 todo.
- `node --test tests/isolation/features.test.ts`: 2/2, with and without `REMIEL_MODELS_DIR`.
- Train ask (CLI), keyword and BGE-M3 alike: kk .967, ru .967, en 1.0, -2: 0, refusal P/R .92/1.0.
- Held-out (+1/0/-2), keyword | BGE-M3: dev 57/64/0 | 98/23/0; test 40/42/0 | 68/14/0; describe-dev 95/1/0 | same; describe-test 69/2/1 | same (first run after the rules were fixed; round-2 code gives 40/30/2; the remaining -2 predates this round).
- Val, one run at 2ae57bd, clean tree, BGE-M3: kk .741, ru .815, en .704; 61 +1, 20 zero, 0 -2; refusal P/R .574/1.0; citation validity 1.0; assess all 1.0, segments 76/76. By category: calc_distance 3/3, calc_sunset 9/9, calc_partial 3/3, unavailable_live_or_private 21/21, unavailable_rules 6/6, **kb 19/39**.
- **Task 3 did not close the val gap.** Round 2 had 59 +1 with kb 20/39. The net +2 is calc_partial (+3) and kb (-1). Description-set gains did not transfer. The cause of the kb loss is unknown; finding it needs per-question val output, which was not read.

### Unfinished actions
- Release image not rebuilt from this branch (REL). Docker latency not remeasured; prototypes and vectors did not change.
- Known, not fixed: transliteration folds "киім" (clothes) into "кім" (who), so Kazakh "who" questions can be labelled visiting rules. The KB has no `rules` field, so only refusal wording is affected; fixing it would send those questions to kNN.
- Known, not fixed: "ЮНЕСКО" inside a place name sends a description request to `heritage` (the one describe-test -2).

### Next step
Orchestrator merges `agent/S6-AI-3` and decides whether to keep the wider description rules given the val result; REL rebuilds the image.

### Blockers
None.

### CONTRACT_REQUEST
- DATA-KB: add `credentials`, `personal_data`, `road_conditions` to the `missing` list in `tools/data/kb/l10n_export.ts` and regenerate `docs/l10n_review.csv`, so the new wording reaches translation review.
- The round-2 requests (CLI warning, CLI README, ADR/architecture note) are done on this branch.

---

## Round 2, 2026-11-30 (branch `agent/S6-AI-2`, master d4f0878 merged): dense path and offline LLM

### Current task
Done: dense intent classification, retrieval-threshold study, LLM study, Docker latency, one final val run. Awaiting orchestrator merge.

### Changed files
- `packages/ai/src/`: `intent.ts` (gated kNN), `prototypes.ts` (new: extra + reject prototypes), `intent-vectors.json` (new, generated, 188 BGE-M3 vectors, 267 KB), `index.ts` (kNN wiring, bare-name clause join), `describe.ts` (script-aware vocabulary), `evidence.ts` (gated kNN is trusted like lexicon), `types.ts` (`intentGate` research override), `knn.test.ts` (new).
- `research/ai-eval/`: `heldout.ts`, `heldout/{dev,test}.json`, `llm-eval.ts`, `build-intent-vectors.ts`, `README.md` (all numbers, in Russian).

### Decisions
- Dense was a no-op before: kNN needed `denseIndex.intents` (absent in the committed indexes) and uncalibrated kNN/retrieval evidence was rejected. Keyword and dense outputs scored identically.
- BGE-M3 gate 0.62 score / 0.07 margin, max-similarity per class plus a reject class. Chosen on `heldout/dev.json`: lowest tried margin whose only -2 answers were the three older keyword ones (0.05 added a toilet -> nearest_medical answer; a Kazakh toilet synonym added to the reject bank before the sweep did not remove it). `test.json` was first run after commit 7e43340 fixed the choice.
- e5-small: no gate (12/63 correct at zero false accepts on raw dev scores vs 42/63 for BGE-M3), so dense does not change e5 answers (Android).
- Retrieval-only answers stay rejected: the zero-error cosine/margin threshold on train + dev traps keeps 4 of 52 correct hits (both embedders).
- kNN `description` stays rejected for a linked place (round 1 policy).
- Fixed two keyword wrong-answer bugs found on dev: a trailing bare place name became its own "describe it" clause; English "deep" matched Kazakh "деп" after transliteration.
- Prototype vectors are shipped (keyed by model id + exact text; missing ones are embedded lazily). After editing prototypes run `node research/ai-eval/build-intent-vectors.ts`; a test enforces coverage.
- `ai.llm` stays false (README, LLM section): no train gain, unsafe intent fallback, free paraphrase not reliably grounded.
- Honesty: dev/test/prototypes are agent-written (same author), machine-written, no native review. Neither `qa_val` nor val gold/failure lists/QA val review files were opened; of val, only evaluator aggregates and per-category totals were read, after the final code.

### Test results (head d739168 + docs commit; 30.11 ~01:55)
- `npm run typecheck`: 0 errors. `npm test -w @remiel/ai`: 17/17. `npm test -w @remiel/cli`: 6/6.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"`: 61 tests, 58 pass, 0 fail, 3 todo (S12-QA's), exit 0.
- `node --test tests/isolation/features.test.ts`: 2/2, with and without `REMIEL_MODELS_DIR`.
- Train ask (CLI), keyword and dense alike: kk .967, ru .967, en 1.0, -2: 0, refusal P/R .92/1.0.
- Held-out dev (+1/0/-2): keyword 56/65/0, BGE-M3 97/24/0. test: keyword 40/42/0, BGE-M3 68/14/0.
- Val, one run at d739168 (clean tree), `REMIEL_MODELS_DIR=<cache> python tools/eval/evaluate.py --split val --cli '["node","apps/cli/src/main.ts"]' --region-graph data/geo/roads.geojson`: kk .704, ru .815, en .667, -2: 0, refusal P/R .587/1.0, citation validity 1.0; assess all 1.0, segments 76/76. **Same ask aggregates as round 1 keyword: no val gain.** 22 unnecessary zeros: kb 19, calc_partial 3.
- Docker (`remiel:latest` + this `packages/ai/src` mounted, `--cpus 4 --memory 8g --network none`, 3 runs): cold single kNN question 4.5-5.3 s (16.6-17.5 s before shipped vectors, over the limit), peak 1.60 GB; 90 questions 10.4-11.2 s, 1.56 GB; byte-identical across runs.
- LLM (4 threads): intent fallback Qwen2.5 29/64 correct, 12/43 traps rejected; Qwen3 5/64, 16/43. Train B5 = B6(qwen25) = B6(qwen3) = 88/2/0; peak RSS 1.7 -> 3.5 GB.
- Model SHA-256 re-verified for both ONNX embedders and both GGUF files against `data/manifests/models.json`.

### Unfinished actions
- The release image has not been rebuilt from this branch (REL owns builds). `.dockerignore` and the Dockerfile do not exclude `intent-vectors.json`; the latency above used a source mount.
- Two S12-QA todo tests ask for more specific refusal wording (password label; road-condition refusal). Not done: outside this round's tasks, and they come from the QA review of held-out answers. Orchestrator decides.

### Next step
Orchestrator merges `agent/S6-AI-2`; REL rebuilds the image and repeats the cold single-question timing on it.

### Blockers
None.

### CONTRACT_REQUEST
- CORE: `apps/cli/src/ask.ts` should pass `onRuntimeError` to `answerQuestions` and print a stderr warning. Today a dense failure after model load falls back to keyword mode silently.
- CORE: `apps/cli/README.md` line on `ai.dense`: it now also classifies rephrased intents (BGE-M3), not only search.
- S0/docs: ADR-006 and architecture describe kNN with e5 on Android; e5 currently has no calibrated gate.

---

## Resumed session 2026-11-30 (branch `agent/S6-AI-ask`, from master 79da218): fewer unnecessary refusals
Current task: reduce `ask` refusals, keep honest abstention. Tuning on the train split only.
Changed files: `packages/ai/src/{describe.ts (new),index.ts,intent.ts,gazetteer.ts,normalize.ts}`.
Decisions: see "Decisions (30.11)" below.
Test results (30.11 ~00:45): train ask before kk .667 / ru .500 / en .600, refusal P/R .39/1.0; after kk .967 / ru .967 / en 1.0, refusal P/R .92/1.0, -2: 0, citation validity 1.0. AI 8/8, CLI 6/6, root 58/58, typecheck clean.
00:50: self-written probes done (not from val): paraphrase set 100/102 (the 2 misses are station names matching several records, so abstention is intended); trap set 42/43 (the miss is a place absent from the KB, abstention is correct). Probes exposed and fixed 3 wrong-answer risks: price question answered with fuel types, "area of Aktau" answered with description, "открывается вид" read as opening hours. AI tests 12/12.
Final val (00:49, code at d4466f4, clean tree), command `python tools/eval/evaluate.py --split val --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` (pinned KB). Before = orchestrator's figures for 79da218:
| val ask | before | after |
|---|---|---|
| mean kk / ru / en | 0.59 / 0.44 / 0.37 | 0.70 / 0.81 / 0.67 |
| refusal precision / recall | 0.41 / 0.96 | 0.59 / 1.00 |
| -2 answers | 1 (en) | 0 |
| citation validity | 1.0 | 1.0 |
Per language +1/0: kk 19/8, ru 22/5, en 18/9. Same aggregates with the current `data/kb/places.jsonl` (`--kb`, 349 lines here). Val assess unchanged (all 1.0, segments 76/76). Both runs lexical: BGE-M3 not found in this worktree, so the dense path was not measured (kNN-classified evidence is still rejected without calibration). Only aggregates were read; the val report's failure list was not opened.
Unfinished: none for this task. Open: 46 abstentions on val against 27 expected, so about 19 are still unnecessary; the train/val gap shows unseen phrasings remain.
Next step: orchestrator merges `agent/S6-AI-ask`. Any further tuning should use new train or self-written data.

Decisions (30.11):
- `description` with a linked place is accepted only when every other word is generic identification wording or is said by that description (`describe.ts`). The old bare "what is" phrase would answer weather/menu questions with a town description.
- Live-time cues (now/today/tomorrow/yesterday in kk/ru/en) abstain for static KB fields; calculations, rules and contacts are unaffected.
- Gazetteer: all inflection readings (greedy stemming turned Сенека into sene); fuzzy needs roots of 5+ chars; short landmark names and quoted brands only when unique and unclaimed (landmarks first); longer non-fuzzy span wins.
- Disclosure: reading `progress/S12-QA.md` (required handoff) shows three validation findings (F-02, F-03). No val gold or val failure list was opened and nothing was tuned to them.

---
Earlier session (29.11):

## Current task
Implement offline AI runtime, ask pipeline, model provenance, and evaluation tooling. I1 is 18:00 UTC+5. Handoff by 18:30.

## Changed files
- `packages/contracts/src/ai-runtime.ts` runtime and search contracts, published at `0f60c4a`.
- `packages/ai/src/types.ts` CLI integration surface.
- `packages/ai-runtime/` deterministic Node ONNX/GGUF, Web WASM, and Android bridge adapters.

## Decisions
- Follow the official case and ADR-006. Tune only on QA training data.
- Keep the competition entry point deterministic and the local LLM experimental.
- Reused R2 bytes in the shared model cache with hard links. Pinned ONNX hashes match HF: bge-m3 `0826f8c1ab9edf1801db86c61919d4d108e8bfc0b809ec823ad366882ff0b77d`, e5-small `f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193`; Qwen3 Q4 matches unsloth `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897`.

## Test results
- `node -v` -> v24.16.0.

## Unfinished actions
Runtime contract and adapters, ask pipeline, models manifest, and evaluation.

## Next step
Publish the runtime contract and typed integration points.

## Blockers
KB contract is published on its stream branch. CORE calculation APIs pending. Frozen QA validation is due after I1.
`docker info --format '{{.ServerVersion}}'` could not connect to Docker Desktop Linux engine. REL owns Docker builds.

## CONTRACT_REQUEST
- CORE: await `answerQuestions(records, { places, calculate, onCalculation, embedder, denseIndex })` from `@remiel/ai`. `calculate` accepts { intent, question, targetPlace? } and returns { citation, facts, record } or null. Facts are a typed projection of CORE data, and `record` is serialized by CORE in its existing calc sidecar. Use `calc:<context.trip_id or qid>#route` for sunset. See `packages/ai/src/types.ts`.
- ANDROID: add `supportsGrammar` to LLM status and support `grammar` / `systemPrompt` completion fields with `grammarApplied` in the response. S6 requires confirmed grammar enforcement before enabling native constrained completions.
- S0: regenerate root lockfile on merge. No root dependency edits in S6.
