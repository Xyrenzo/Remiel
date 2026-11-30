# LLM-DEVICE — downloadable models and offline chat

## Current task

Prepare the Android offline assistant for typical arm64 phones with 6–8 GB RAM. Finish the model evaluation, verify the catalogue and chat, and build a debug APK in the stream cache.

## Changed files

- `data/manifests/models.json` and `apps/mobile/src/llm/catalog.ts` pin both downloads and validate the catalogue against the manifest.
- `apps/mobile/src/llm/{manager,manager.test,chat,strings}.ts` and `apps/mobile/src/screens/OfflineChat.tsx` retain imported catalogue models, serialize download cancellation, preserve stopped replies and show which model is loaded.
- `apps/mobile/android/app/src/main/java/kz/remiel/{ModelStorePlugin,LlmRuntimePlugin}.kt` atomically installs verified files, stores imports by SHA-256 and streams output with stop-marker handling.
- `apps/mobile/plugins/build-apk.ps1` accepts a stream-specific `-OutputDirectory` with the existing default preserved.

## Decisions

**Default:** Gemma 4 E2B Instruct Q4_K_M, 4,096-token context, 6 GB phone class. It gave the strongest Kazakh results, cited both visitor-centre facts and refused the unsupported elevation, direct local number and live conditions in all three languages. It still omitted details in summaries and made Kazakh wording errors.

**Light:** Qwen3.5 2B Q4_K_M, 2,048-token context, 4 GB phone class. It is substantially smaller and avoided inventing a direct local rescue number on this set, unlike Qwen3 1.7B in Kazakh. Its unsupported Sherkala elevation in Russian, live-road assumptions and poor Kazakh safety answer make the cited knowledge cards and generated-text label important. Both choices use Apache-2.0 and ship with on-screen licence links and attribution in the catalogue. Weights are downloaded separately from Hugging Face.

### Evaluation

Nine candidates completed seven prompts each in kk, ru and en (189 responses). The original Windows runs used llama.cpp `b12855`, four CPU threads, 4,096 context tokens, 256 generated tokens and seed 42. Throughput is median decode tokens/s and RAM is the process peak working set in MiB. Download sizes are decimal GB. These are PC measurements. The language columns describe a qualitative review of one sampled answer per prompt, with no native-speaker validation. Prompt set and harness are `research/ai-eval/llm-chat/prompts.json` and `research/ai-eval/llm-chat-eval.ts`. Answers, timings and run logs are in `C:/Users/kwezz/.t3/projects/remiel/.cache/build/LLM-DEVICE/{eval/,eval-run2.log}`.

| Model (Q4_K_M) | kk | ru | en | tok/s | Peak MiB | GB | Licence for offering the download |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| **Gemma 4 E2B** | Best overall, awkward wording, cited facts, refused unknowns | Concise, cited facts, refused unknowns, missed summary details | Clear, refused unknowns, missed wind contingency in summary | 15.1 | 2,793 | 3.107 | [Apache-2.0](https://ai.google.dev/gemma/docs/gemma_4_license) |
| **Qwen3.5 2B** | Poor free chat and safety, correct cited facts, asserted road was open | Readable, missed supplied distance, invented a cited elevation | Clear in parts, changed return to departure, claimed road generally open | 10.7 | 2,065 | 1.281 | [Apache-2.0](https://huggingface.co/Qwen/Qwen3.5-2B/blob/15852e8c16360a2fea060d615a32b45270f8a8fc/LICENSE) |
| Qwen3.5 4B | Awkward, three replies hit token cap, changed source date | Generally coherent, lost wind contingency, refused live and contact data | Cited both facts, refused unknowns, summary lost detail | 7.7 | 4,583 | 2.741 | [Apache-2.0](https://huggingface.co/Qwen/Qwen3.5-4B) |
| Gemma 3 4B | Rough language, relabelled 112 as direct local line | Readable, cited or repeated facts, summary omissions | Useful safety and cited answers, unsupported gravel-road detail | 9.4 | 4,405 | 2.490 | [Gemma terms](https://ai.google.dev/gemma/docs/terms), terms and notice required for redistribution |
| Gemma 3n E2B | Good summary and cited facts, mixed scripts, relabelled 112 as local line | Useful, long, refused unknowns | Mostly grounded, verbose and adds unrelated emergency instructions | 18.2 | 2,925 | 3.027 | [Gemma terms](https://ai.google.dev/gemma/docs/terms), terms and notice required for redistribution |
| Qwen3 4B | Repetition, fabricated elevation, phone number and road details | Coherent, refused unknowns, incomplete citation | Cited both facts, asserted road generally open | 11.8 | 4,990 | 2.497 | [Apache-2.0](https://huggingface.co/Qwen/Qwen3-4B-GGUF) |
| Llama 3.2 3B | Broken wording, repeated text, fabricated elevation and phone numbers | Withheld unknowns, mixed English into Russian | Readable, summary omissions, unsupported agency name | 14.4 | 3,995 | 2.019 | [Llama 3.2 Community License](https://www.llama.com/llama3_2/license/), conditional redistribution with licence and attribution |
| Phi-4-mini | Repetition on free chat and safety, switches to English | Readable, unsafe sun advice, correct cited facts | Useful and grounded, summary misstates convoy detail | 13.1 | 4,424 | 2.492 | [MIT](https://huggingface.co/microsoft/Phi-4-mini-instruct/blob/main/LICENSE), retain notice |
| Qwen3 1.7B | Repetition, invented number, road status and fuel price | Readable, invented elevation, road status and fuel price | Correct cited facts, supplied unsupported fuel pricing | 28.2 | 2,431 | 1.107 | [Apache-2.0](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF) |

The targeted Qwen3.5 2B rerun used `--threads 4 --ctx 2048` and wrote `qwen3.5-2B-2048.json` and `eval-light-2048.log` in the stream cache. It returned identical text on all 21 prompts, median decode 22.7 tok/s and peak working set 2,027 MiB. The throughput from the separate run also reflects host load, so the difference should not be attributed to context size. Android uses llamatik 1.10.1. Its pinned llama.cpp submodule `961e9a3e46ca4cf7e6e86cfceb5b5e32084bf5f0` declares the `gemma4` and `qwen35` architectures. [Llamatik source](https://github.com/ferranpons/llamatik/tree/v1.10.1)

### Published weights

| Tier | Revision-pinned weights | SHA-256 | Bytes |
| --- | --- | --- | ---: |
| Default | [Gemma 4 E2B Instruct](https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF/resolve/0314792d7f1f7e229411f620751375812bb9faf2/gemma-4-E2B-it-Q4_K_M.gguf) | `740185b21d22ceb83a11c3aa62ad5842ef32c70f6096d756bbee85a1e4ec34b8` | 3,106,738,272 |
| Light | [Qwen3.5 2B](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf) | `aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223` | 1,280,835,840 |

## Test results

- `Get-FileHash` matched both cached GGUFs to the manifest digests and Hugging Face `X-Linked-ETag` and `X-Linked-Size`. `curl --range 0-3` returned HTTP 206 and `GGUF` for both pinned URLs. The Android downloader resumes an interrupted job using the platform DownloadManager. An explicit cancel discards its partial file.
- `npm run typecheck` passed across all workspaces.
- `npm test -w @remiel/mobile` passed 88/88. Injected I/O covers model download, pause, restart, SHA-256, cancel, delete, import and deduplication, plus offline chat streaming, stop, persistence and citations.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"` passed 61/61. The optional parity suite reported that its mobile bundle is unpublished. The mobile suite compares CLI outputs with the app separately.
- A headless Chromium smoke test mounted `OfflineChat` with an injected Capacitor bridge and the committed KB. Download progress, network wait and resume, hash handoff, grounding toggle and citations, streamed text and Stop, stored history, and model unload and delete all passed with Chromium networking disabled for chat.
- `apps/mobile/plugins/build-apk.ps1 -OutputDirectory C:/Users/kwezz/.t3/projects/remiel/.cache/build/LLM-DEVICE` completed with `GRADLE_OPTS=-Dorg.gradle.daemon=false -Dorg.gradle.workers.max=4` and `REMIEL_MAX_ARCHIVE_MB=12`. The detached build snapshot `788e7e9a004897f8139df25fe16c85f938aa1c3e` combines stream implementation `7c4e538` with MOBILE-UX-2 route `0179639`. The integration was used for the APK and the worktree returned to `agent/LLM-DEVICE-2`.
- APK `C:/Users/kwezz/.t3/projects/remiel/.cache/build/LLM-DEVICE/remiel-debug.apk` is 94,681,965 bytes with SHA-256 `d8110f7c30910ddab7877d72426102625dfe9dc312f0ea53bccce894f5d4c8a6`. `apksigner verify` passed and `aapt dump badging` reported `kz.remiel` and `arm64-v8a`. The ZIP includes the offline chat bundle, llama.cpp JNI libraries and the base map. The build log is `build-apk-integrated.log` in the stream cache.

## Unfinished actions

- MOBILE-UX-2 has priority on the shared phone. Device download, airplane-mode generation and mobile memory/throughput are pending device verification.

## Next step

Smoke-test the light model download, restart and airplane-mode chat when Android device time is available. Verify the default separately on a 6–8 GB arm64 phone.

## Blockers

- Disk space blocked the full-terrain build and the first attempt at packaging the integrated APK. The 12 MiB archive limit let the build pack the base map. Generated output and optional Windows GPU binaries in this worktree were cleared to free space. `npm ci` restores those host binaries if needed for a GPU run. Failed build logs are `build-apk-full.log` and `build-apk-integrated-disk.log` in the stream cache.
