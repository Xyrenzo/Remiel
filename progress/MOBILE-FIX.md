# MOBILE-FIX — slow offline chat on a 3.8 GB phone, UI bugs from the redesign

## 1. Current task

Started 30.11 20:33 UTC+5 on `agent/MOBILE-FIX` from master 38085c5 (master cd2a538 merged, docs only). Code for both problems is committed. Device measurements are waiting for the user to unlock the phone (locked since about 20:55).

## 2. Changed files

- LLM: `apps/mobile/src/llm/{memory.ts,memory.test.ts}` (new), `{chat,manager,ports,catalog,strings}.ts`, `offline-chat.css`, `screens/OfflineChat.tsx`, tests; `data/manifests/models.json` (mini entry).
- Android: `LlmRuntimePlugin.kt` (`nBatch`, timing log lines without prompt or answer text), `ModelStorePlugin.kt` (`coreMaxKhz`), `AppearancePlugin.kt` (new), `MainActivity.java`.
- UI: `src/{theme.ts,keyboard.ts}` (new), `src/tests/keyboard.test.ts`, `ui.tsx` (Sheet in a body portal), `App.tsx`, `main.tsx`, `styles.css`.

## 3. Decisions

- **Cause of the slowness (measured on the PC, llama.cpp b12855).** llamatik passes its batch size to `n_batch`, and the app passed 512. The compute buffer is then about 497 MiB for Qwen3.5 0.8B, 507 MiB for 2B and 550 MiB for Gemma 4 E2B (vocabulary of 150–250k tokens). At batch 64 it is 62–69 MiB. It is anonymous memory, which Android cannot drop, so it pushed the memory-mapped weights out on a phone with about 1.15 GB free. Context size matters little: KV is 12 MiB at 1024 and 24 MiB at 2048 tokens.
- **llamatik 1.10.1 source** (`library/src/commonMain/cpp/llama_embed.cpp`): the `useMmap` argument is stored and never applied (llama.cpp's default, mmap on, is used); `n_rs_seq` is fixed at 16; `n_threads_batch` is llama.cpp's default (4), so the thread setting affects decoding only; the context is cleared before every answer.
- **Load profile** (`memory.ts`): under 5 GB RAM, or when the model does not fit with its own context: context ≤ 1024, batch 64, answer ≤ 256 tokens; otherwise the model's context and batch 128. A short context drops the lowest-ranked knowledge notes until the question fits.
- **Memory guard:** needed = file + 24 KiB × context + 1.1 MiB × batch + 200 MB; warning when it exceeds 1.1 × `availMem` or the system reports low memory. The warning offers the smaller model (use or download) and "load anyway". The recommended card is the most capable tier that fits.
- **Threads:** only cores above the lowest clock class, 2–4 (`coreMaxKhz` from sysfs). To be confirmed by the 2 vs 4 measurement.
- **Mini model:** Qwen3.5 0.8B Q4_K_M, Apache-2.0 (LICENSE fetched at base revision `2fc06364`), 532,517,120 bytes, SHA-256 `bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517`, `unsloth/Qwen3.5-0.8B-GGUF@6ab461498e2023f6e3c1baea90a8f0fe38ab64d0`. Pinned URL answers 206 with `GGUF`; `X-Linked-Size`/`X-Linked-ETag` match the cached file.

### Mini candidates (PC, 4 threads, context 2048, 21 prompts, same harness and prompts as LLM-DEVICE)

Qualitative review of one answer per prompt by the agent; no native speaker. Speed was measured while other programs ran. Answers: `.cache/build/MOBILE-FIX/eval/`.

| Model Q4_K_M | Licence | Bytes | PC tok/s | Peak MiB (batch 512) | kk | ru | en |
|---|---|---:|---:|---:|---|---|---|
| **Qwen3.5 0.8B** | Apache-2.0 | 532,517,120 | 17.8 | 865 | Weak free chat and safety; cited facts and summary correct | Readable; cited facts right; invented a height, fuel price, road status | Good summary and cited facts; invented a phone number and road closure |
| Qwen3 0.6B | Apache-2.0 | 396,705,472 | 32.2 | 1,062 | Repetition loops, unusable | Odd advice, invented a phone number and height | Mostly readable, invented height |
| Gemma 3 270M | Gemma terms | 253,115,424 | 37.1 | 394 | Gibberish | Off-task, empty or false | Empty or false (3,900 m for Sherkala) |

Not run: Gemma 3 1B-it (806,058,272 bytes, over the ~700 MB limit; Gemma terms). The mini model also invents facts; the chat's "unverified" label and the cited knowledge card stay essential.

- **UI (c)** reproduced on the phone. Cause: `main` has `isolation: isolate`, so a sheet's `z-index: 60` stayed under the tab bar and top bar. Sheets now render into `body` and close on `hashchange`; the tab bar is hidden while the keyboard is up.
- **UI (a), (b)** did not reproduce on the installed build (20:12, SHA-256 `d589eab1…`): light and sun themes rendered a pale date field and a dark selected label, also after a cold start and after switching. The native date picker did stay dark in the light theme on a phone in dark mode. Hardening: theme set before first paint, transitions off during a theme switch (likely cause of a stale colour on WebView, not proven), explicit ink colour for the date field, Android night mode mirrors the app theme.
- Also fixed, seen on the phone: the four theme buttons broke words mid-way (now 2×2); the chosen segment was nearly invisible in the sun theme.

## 4. Test results (commit 8ee3400)

- `npm run typecheck -w @remiel/mobile` → exit 0.
- `npm test -w @remiel/mobile` → 113/113.
- `REMIEL_PMTILES=…/mangystau.pmtiles npm run test:e2e -w @remiel/mobile` → 12/12.
- Dev server, headless Chrome 360 px, 8 combinations (system light/dark × system/light/dark/sun theme), cold and after a live switch: date field contrast 13.8–18.4:1, selected tab 15.3–21:1; sheet covers the bars; tab bar hidden with a shrunken viewport and focused search; `/preview.html` without page errors.
- Benchmark APK (debug, id `kz.remiel.bench`, base map only): built in 2 m 20 s, 94,764,586 bytes, SHA-256 `a15505899e7dcdc3f0a4b8834d74b57f1256a965f852c9dfb75b90bbcd1caa57`.

## 5. Unfinished actions

- Phone: install the benchmark app, measure mini and light (old settings against new, 2 vs 4 threads), calibrate `RUNTIME_BYTES`, uninstall it.
- Final debug and signed release APKs, `adb install -r`, screenshots, root tests.
- README / THIRD_PARTY entries for the mini model.

## 6. Next step

Unlock the phone, then `adb install -r .cache/build/MOBILE-FIX/bench/remiel-debug.apk` and run the benchmark driver.

## 7. Blockers

- Phone locked (keyguard on). Not bypassed. Asked the user to unlock and tap "Install"; a background waiter watches `isKeyguardShowing`.
