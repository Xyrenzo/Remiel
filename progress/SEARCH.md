# SEARCH — progress (branch `agent/SEARCH`, from master `13812fd` = `eff0f74` + one orchestrator progress-log commit)

## Current task
Done (30.11). Typo-tolerant place search: shared matcher, mobile destination/start picker, assistant fallback. Awaiting orchestrator merge. Not pushed.

## Changed files
- `packages/ai/src/fuzzy.ts` (new, no imports), `packages/ai/src/sound-link.ts` (new), `fuzzy.test.ts` (new).
- `packages/ai/src/gazetteer.ts`, `index.ts`; `packages/ai/package.json` (export `./fuzzy`; no new dependencies).
- `apps/mobile/src/domain/places.ts`, `screens/Plan.tsx`, `i18n/{kk,ru,en}.json` (key `placeDidYouMean`), `tests/place-search.test.ts` (new). No style or `ui.tsx` changes.

## Decisions
- Two keys. `foldName`: Cyrillic/Latin to one spelling, Kazakh letters to the base sound, `y/і/ы -> i`, `q -> k`, `zh/dzh/dj -> j`, `kh -> h`, doubled letters merged. `soundKey`: also `ж з ш ч дж` as one letter, spaces dropped. к/қ, г/ғ, н/ң, о/ө, у/ұ/ү, х/һ already merge in `foldName`.
- Ranking: exact, prefix, word prefix, substring, same sound, Damerau-Levenshtein on sound keys (0 edits below 4 letters, 1 below 8, else 2), words in any order, trigram overlap (Dice >= 0.6). Feature words ("гора", "mosque", "смотровая") never identify a place alone. "(near Aktau)" remarks are excluded from misspelling matches.
- Picker: names containing the typed text keep the old order (key places first). Guesses appear only when there is no such name, or only a mid-word substring; then "Возможно, вы имели в виду «Бозжыра»?" is shown above the list. The index is built once per list of places (WeakMap). An empty query behaves as before.
- Assistant (`sound-link.ts`), much stricter than the picker:
  - runs only when no exact, stem or region-anchored name was found, and only when `fuzzy` is on;
  - only landmarks, sacred sites, viewpoints, museums, attractions, heritage sites, protected areas and settlements; never businesses or service points; never the town that shares the region's name;
  - same sound for names of 6+ letters (also in Russian case forms and with Kazakh case endings); one wrong letter only for 8+ letters, same first letter, and not a letter appended after the whole name ("бекет атау");
  - one winner: another place at equal or better cost anywhere in the text, or any other place on the same words, means no link; an older distance guess at another place also blocks it.
- Such a match is `method: 'fuzzy', sound: true` (`LinkedEntity` in `packages/ai`, contracts unchanged). `index.ts` answers it like a `stem` match (calculator target, calibration signal `stem`).
- The gazetteer's own `editDistance` was replaced by the shared one, capped at the existing limit (same matches).
- Тұзбайыр (salt flat) has no road node in the KB, so the picker offers «Тұзбайыр шолу нүктесі» (its viewpoint).
- `kk` string for `placeDidYouMean` is machine-written (catalog stays `machine_translated`).

## Test results (30.11 19:40-19:44, code at `6d61d8b`)
- `npm run typecheck` exit 0; `@remiel/ai` 62/62 (was 43); `@remiel/mobile` 102/102 (was 97); `@remiel/cli` 7/7; `node --test --test-concurrency=1 "tests/**/*.test.ts"` 61/61.
- `npm run build -w @remiel/mobile` succeeded (run at `4a209d0`, after the `./fuzzy` export; later commits touch only the gazetteer side of `packages/ai`).
- `python tools/eval/evaluate.py --split <s> --cli '["node","apps/cli/src/main.ts"]' --region-graph <frozen graph>` (graph = `d4b7559:data/geo/roads.geojson.gz`, sha256 d3c934d8...; keyword = `--lexical`; BGE = `REMIEL_MODELS_DIR=C:\Users\kwezz\.t3\projects\remiel\.cache\models`).

| ask (+1 / 0 / -2) | keyword kk, ru, en | BGE-M3 kk, ru, en |
|---|---|---|
| train (30 each) | 29/1/0, 29/1/0, 30/0/0 | same |
| val, development (27 each) | 27/0/0 x3 | same (CLI fell back to keywords: dense index does not match val's frozen KB) |
| test, held-out (21 each) | 15/6/0, 11/10/0, 15/6/0 (41/63) | 15/6/0, 13/8/0, 15/6/0 (43/63) |

- Test: one run per mode after the last code change; only the printed totals and a count of dense-fallback warnings (0) were read. Questions, gold, reports and outputs were not opened; no code changed afterwards. Totals equal S6 round 4: no gain and no loss on this split.
- Citation validity 1.0 everywhere; refusal P/R train .92/1.0, val 1.0/1.0, test .353/1.0 (keyword), .375/1.0 (BGE). `assess` train and val: all F1 1.0.
- False-positive sweep: 21,891 one- to three-word phrases from KB texts, app strings and train/val questions gave one by-ear link, a correct one ("боджире" -> Бозжыра, train).
- Desktop timings (not measured on a phone): picker index 27 ms once, "Бочира" 2.4 ms per search, a 7-word query 12 ms; by-ear step alone 0.6 ms on a 27-word question; whole `link` on it 24 ms.

## Unfinished actions
- Picker not checked visually or on a phone; APK and release image not rebuilt.

## Next step
Orchestrator merges `agent/SEARCH`.

## Blockers
None.

## Open issues (behaviour of the base code, not changed here)
- Route question about an unknown place with only `context.node`: the gazetteer falls back to that node as the destination. Observed on this branch: "как доехать до Алматы" from Aktau answers "0 км, 0 мин". The context fallback is unchanged from the base commit (read there; the base CLI was not re-run). Suggestion: never take `context.node` as a `route_howto` destination.
- "из Актау в Бочиру": Aktau is found as written, so the fallback does not run (as specified) and only Aktau is linked; by the code, a route question would then target Aktau.
- A route answer does not name the destination it understood, so a traveller cannot see which place a misspelling was read as.
- The by-ear rules deliberately miss some typos, e.g. "шеркола" in a question (7 letters, one wrong vowel). The picker finds it.

## CONTRACT_REQUEST
None.
