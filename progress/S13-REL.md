# S13 REL — progress

## Current task

`agent/S13-REL-4` (30.11, 20:12-20:50 by `date`, from `38085c5`): full release rehearsal. Done. Nothing pushed or published; condense script not run. Master has one later commit `da3eb84` (progress log only). Sections after "Previous: release docs" are older.

## Changed files

- `README.md` (Docker/package measurements), `SUBMISSION.md` (rehearsal values), `docs/release_checklist.md` (new section 0, step 6 wording), this file.

## Decisions

- The package carries the signed release APK only. The tool has one APK slot (`--apk` -> `app/remiel.apk`); no tool change. The debug APK (544820164 bytes, sha256 `7db56effc1aca92fe22d5e76cf0a69a721f0a4707ab0114769e1fdaa1e7a82f1`, hash checked) can be a separate release asset (< 2 GiB).
- Values in `SUBMISSION.md` are marked "Репетиция, пересобрать после сжатия"; the checklist says to replace every one.
- The README is packaged, so it was committed first (`0400f24`) and the package rebuilt from it. `SUBMISSION.md` is not packaged.

## Test results

Docker: Engine 29.9.2, VM MemTotal 10428305408, all runs `--network none --cpus 4 --memory 8g`; shared, loaded machine. Logs: `dist/rehearsal/` in this worktree (not committed).

- `node tools/package/src/final-rebuild.ts --apk <cache>/build/S7-ANDROID/remiel-release.apk` at `38085c5` -> FINAL REBUILD OK, 20:14:05-20:17:21 (includes materialize, 12 assets / 1179481910 bytes, docker build with cache, smoke PASS: regional assess 1.74 s, fixture 0.75-1.08 s, ask 1.02 s). Archive 1474166945 bytes, `ab27022fbd4af8b1163f3d1d5c691ba61120518ffa7d0ec3bc6eda0347552364`.
- Same with `--skip-docker` at `0400f24` -> FINAL REBUILD OK: 72 files, countedBytes 1796625155 (1796656904 with manifest.json 24816 and SHA256SUMS 6933), archive 1474167477 bytes, sha256 `590ffb8e7dfc32857f4bdeb3e15b3b565ef0ce41c4321a528f47cd56cf601a39`, 0 parts (< 1900000000 and < 2147483648), archive hash + clean `tar -xzf` + `cli.ts verify` -> package OK, packaged APK hash equal, no manifest warnings. Splitting was not exercised on this artifact (covered by `pack.test.ts`).
- Manifest of the first build vs `git ls-files`: untracked entries are only the APK, unpacked `roads.geojson`, models and tiles.
- `apksigner verify --print-certs` on the release APK: v2 and v3 true, cert SHA-256 `ab5b1966...da77` (matches checklist). `unzip -l`: 4 pmtiles inside. No device test by REL.
- Images (code `38085c5`): `remiel` `sha256:16aff8d3b8071c04be9814f68a6c46c01137c3ef845ccdabd575ab6644e51737`, 4223299332 bytes; `remiel-lexical` (`docker build -t remiel-lexical .` in a separate clone at `38085c5`, build cache reused) `sha256:a5896e1e3fb2fc4b3e2f9d71ad902c2f9737cc2d64c1bd90004e741630190cfa`, 3206769528 bytes.
- Lexical smoke: run 1 FAIL (default regional graph assess 5.02 s > 5), run 2 PASS (3.12 s).
- `python tools/eval/evaluate.py --split val --kb data/kb/places.jsonl ... --cli '["node","tools/package/src/docker-cli.ts"]'`, both images -> assess 46 trips all F1 1.0, segments 76/76; ask 81/0/0, refusal P/R 1.0/1.0. Batches BGE / lexical (slower of two): region 2.72 / 4.56 s (12), synthetic 0.99 / 1.77 s (34), ask 12.94 / 6.77 s (81).
- Byte identity Docker vs Windows host, same retrieval mode: all 4 files SAME in both modes; dense == lexical too. sha256 prefixes: assess `a5866481`, assess calc `da6df7c9`, answers `0134ffa1`, answers calc `a1c7b957`.
- Cold single record, BGE image, new container each: assess 12 regional trips once 1.51-2.04 s; first trip x5 1.53-1.80 s. ask without model load (3 qids x5) 1.63-2.06 s.
- **ask with model load** (12 of 81 val questions load BGE-M3, found by per-process maxRSS). QA-helicopter-ru, QA-road-state-now-ru, QA-calc-distance-07-ru, x5 each, 3 series: A (20:20-20:28) 5.87-28.56 s, 4/15 over 15 s; B (20:29-20:32) 3.54-5.55 s, 0/15; C (20:32-20:38) 3.85-36.27 s, 7/15. Total 11/45 over 15 s. `--no-dense`, same questions: 1.7-2.2 s in B, up to 8.83 s otherwise. Inside a running container (no container start) 4.0-4.5 s; host from source 4.3-6.2 s. No fallback warning; 188/188 intent vectors precomputed. Cause of the spread not established; probable host load / memory pressure (inference: 1.2-4 GB free at the checks, other agents and an Android emulator running).
- Peak `memory.peak`: ask 81 1802072064; one model question 1.64-1.86 GB; one non-model question 0.53-0.55 GB; assess 12 regional 545214464; oom_kill 0.
- `npm run ci` -> exit 0, 418/418. `node --test --test-concurrency=1 "tests/**/*.test.ts"` -> 61/61. `npm test -w @remiel/package-tool` -> 14/14. Python unittest oracle OK, eval 6/6 OK. `freeze_val.py --check` and `--split test` -> Verified, 1 re-pin each. (Run after the README commit, with only SUBMISSION/checklist modified.)
- Not run: mobile e2e, APK build, held-out test, condense script, arm64 image, cacheless Docker build.

## Unfinished actions (can block or affect the morning run)

- Disk: free space on C: went 40 -> 14 GB during the rehearsal (my `dist/` and Docker build cache; other agents also active, split not measured). Docker build cache 18.39 GB (11.06 reclaimable), not pruned.
- Cold single `ask` with BGE-M3 can exceed 15 s on a loaded machine. Measure on a quiet one. The plain `docker build` image is lexical and has the same val bytes. Which mode to submit/recommend, or whether to speed up model load, is an orchestrator/CORE/AI decision.
- Committed `tools/eval/results/answers_val.jsonl` differs from current output (15 of 81 lines); `assess_val.jsonl` matches. Owner: QA/orchestrator, before freeze.
- Any commit that changes code or data requires new image and README measurements; every rehearsal value in `SUBMISSION.md` must be replaced after condensing.
- `TODO(user)` fields, hosting, upload, device test: user.

## Next step

Merge `agent/S13-REL-4`; morning: follow `docs/release_checklist.md`.

## Blockers

None for the rehearsal.

## Previous: release docs (`agent/S13-REL-docs`)

`agent/S13-REL-docs` (30.11, from 19:37, from master `c01c9fe`): release documents and re-pin of the frozen eval manifests. Done. No product code changed, nothing pushed or published. The sections after "History" are older.

### Changed files

- `THIRD_PARTY.md` (rewritten), `README.md`, `SUBMISSION.md`, `docs/release_checklist.md`, this file.
- `data/manifests/{val,test}_freeze.json` (`repins` appended, original fields untouched).
- `tools/oracle/freeze_val.py`, `tools/oracle/test_freeze_val.py` (new), `tools/eval/evaluate.py` (reads the committed KB snapshot), `tools/eval/snapshots/val_kb_places.jsonl` (new, 740209 bytes, sha256 `7e4b2266...e609`).

### Decisions

- Re-pin keeps the original hashes and appends time, reason, evidence and new hashes. `--check` refuses a re-pin of anything except `roads.geojson` and `mitigations.csv`, or one without reason/evidence. Gold, questions and trips are unchanged.
- Test was not run for the re-pin (held out); the manifest says answer equality across graphs is unchecked.
- The val KB snapshot is committed because it was readable only via `git show 45a9f8d`, which the planned history condensing removes from the published history.
- Checklist order: freeze content -> condense -> build from `preview/clean-history` -> docs-only SUBMISSION commit -> user push. Reason: `manifest.json` must record a commit that exists in the pushed history. Condensing stays the last history rewrite before the push.
- Licence status in THIRD_PARTY distinguishes checked (installed npm `license` field, Maven POM, licence file) from "by link" (model licences from the manifest, not re-fetched) and unchecked.
- `SUBMISSION.md`: `TODO(user)` = only the user; `TODO(release)` = produced by the final build.

### Test results

- `npm run ci` -> exit 0, 383/383.
- `REMIEL_MOBILE_BUNDLE=apps/cli/test/parity-bundle.ts node --test --test-concurrency=1 "tests/**/*.test.ts"` -> 63/63.
- `npm test -w @remiel/package-tool` -> 14/14.
- `python -m unittest discover -s tools/oracle -p 'test_*.py'` -> OK; same for `tools/eval` -> 6/6.
- `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` -> macro-F1, micro-F1 factors and mitigations 1.0, 76/76, 0 mismatches. Same on the frozen graph (from `6d79039`, sha256 `d3c934d8...`); 6/46 records differ only in the coverage source string inside `factors`. Current-graph output equals committed `assess_val.jsonl` (`a5866481...`).
- `... --skip assess` (default frozen KB from the new snapshot, lexical) -> 81/0/0 (dev set).
- `freeze_val.py --check` and `--split test` -> Verified, 1 documented re-pin each.
- Graph comparison frozen vs current: 121591 edge ids, 0 geometry differences, only `no_coverage` (1470) and `provenance_ref` (61761) differ.
- After `git merge master` (SEARCH, `518a0b6`): `npm run ci` 407/407, root 63/63, package-tool 14/14, val assess unchanged, val ask (current KB, lexical) 81/0/0. README error examples re-run: both still reproduce; "Боджира" now resolves.
- Not run: Docker, APK build, mobile e2e, package build, held-out test, condense script.

### Unfinished actions

- Final APK, Docker, package and history condensing: `docs/release_checklist.md` (01.12 morning).
- `TODO(release)` / `TODO(user)` in `SUBMISSION.md`. Slides must carry the THIRD_PARTY §5 list.
- Unverified licences are marked in `THIRD_PARTY.md` (Gradle build tools, Docker base image, QuickJS engine, libwhisper/libomp, terrain Python packages, cited pages; model licences by link).
- `ask` metrics table is from `13812fd`; post-SEARCH test numbers (41 keyword, 43 BGE-M3, frozen graph) are quoted from `progress/SEARCH.md`, not re-run by REL. QA default mode on `13812fd` gave 41: difference not investigated.

### Next step

Merge `agent/S13-REL-docs`, then follow the release checklist.

### Blockers

None for this task.

## History

### Current task

`agent/S13-REL-3` (30.11, about 01:12-01:32 by the machine clock): re-measured Docker/val on master `61b798d` (merged), built a strict trial package, added the one-command final rebuild. Done. The final release is rebuilt on 01.12 (`docs/release_checklist.md`, last section).

### Results 30.11 (agent/S13-REL-3)

- Changed: `tools/package/src/final-rebuild.ts` (new), `README.md` (measurements, val metrics), `SUBMISSION.md` (deadline, trial package), `docs/release_checklist.md`, this file.
- Decision: one script for stage -> docker build -> smoke -> strict package -> archive hash -> clean extract -> verify -> APK hash, because `make` is unavailable on this Windows host. `--apk` is mandatory.
- Docker VM `MemTotal` 10428305408, Engine 29.9.2, 12 CPUs. All runs `--network none --cpus 4 --memory 8g`.
- Images from `61b798d` inputs (218 files under apps/packages/config/data match by SHA-256): BGE `sha256:5f7e43a89348...` 4221939435 bytes; lexical `sha256:8d9be799e52a...` 3205408095 bytes. The later rebuild inside final-rebuild has the same size and a new ID `sha256:20ab7f6a5113...`.
- `node tools/package/src/docker-smoke.ts --image remiel|remiel-lexical` -> PASS both; regional one-trip 2.07 / 2.03 s.
- `REMIEL_IMAGE=<img> python tools/eval/evaluate.py --split val --kb data/kb/places.jsonl --cli '["node","tools/package/src/docker-cli.ts"]' ...` -> assess 46 trips, all F1 1.0; ask 81: 59 / 22 / 0, 46 abstentions, refusal P 0.587 R 1.0, 22 manual audits not done. Same scores for both images. Slower batch BGE/lexical: region 2.82/4.68 s (12), synthetic 0.93/0.97 s (34), ask 13.24/5.21 s (81). All 4 output and calc files byte-identical to Windows source runs in each mode.
- One record, 5 repeats: assess 1.98-2.12 / 1.96-2.23 s; ask 2.16-2.55 / 1.98-2.12 s. Peak memory: ask 1514737664 / 545923072; assess 537792512 / 538460160; no OOM kills.
- Earlier on images from `d4aae87` under load: 4 of 24 one-trip regional `assess` runs exceeded 5 s (5.60, 5.62, 5.92, 9.84); first smoke pass failed on both images, repeat passed. Recorded in README.
- `npm run ci` -> 248/248. `node --test --test-concurrency=1 "tests/**/*.test.ts"` -> 61 tests, 58 pass, 0 fail, 3 todo (known `ask` wording gaps).
- `node tools/package/src/final-rebuild.ts --apk <cache>/build/S7-ANDROID/remiel-debug.apk` at `c92fba6` -> FINAL REBUILD OK: 62 files, counted 903599095 bytes (903625757 with manifest.json and SHA256SUMS), archive 585034140 bytes, SHA-256 `c916431d8bfc72909e19c76d18ba0a3a9801c96a0c82306efbb2e4decbdf479d`, not split, no manifest warnings.
- APK packaged: 93797610 bytes, SHA-256 `fde912fd799651b34a507e11dc98f5e80cd28c69482a6de9622c2e21e2f4b147`. The shared file was replaced during this session (previous 89330204 bytes, `d5a0efa7...`, kept as `remiel-debug.prev.apk`). Not device-tested by REL. The trial archive predates a one-phrase README wording fix about when the loaded-machine runs happened.

### Open (30.11)

- Final APK from MOBILE-INT, then final rebuild; `SUBMISSION.md` TODO(release) fields, hosting, visibility, upload (user).
- QA: committed `tools/eval/results/{assess,answers}_val.jsonl` differ from current CLI output (15/46 and 32/81 records).
- CORE/AI: 20/39 `kb` val questions score +1; description questions are often refused (e.g. `QA-kb-torysh-description-ru`).
- linux/arm64 image not built.

### Reconstructed from d142c25 / f6e0adb (30.11 ~00:40-00:56, previous agent; not re-run by this agent)

- `d142c25` added `tools/package/src/docker-cli.ts` so `tools/eval/evaluate.py` drives the image under `--network none --cpus 4 --memory 8g`.
- `f6e0adb` recorded in README: Docker VM 7,998,676 kB; image with BGE-M3 4,221,876,130 bytes, lexical 3,205,346,350 bytes; val batch `assess` 0.31/0.27 s/trip (regional graph), `ask` 0.11/0.08 s/question; one-record runs 2.3-5.0 s, one early smoke run 7.49 s; peak memory 1,499,717,632 bytes (`ask`, BGE-M3); val: 46 trips with F1 1.0, ask 81 questions (kk 0.59, ru 0.44, en 0.37); Docker and Windows source outputs byte-identical. It did not record the image commit.

The older sections below describe the 29.11 state; superseded items are marked in "Unfinished actions" and "Blockers".

### Changed files

- `Dockerfile`, `.dockerignore`, `Makefile`, `tools/package/{package.config.json,src/,test/,notices/}`
- `README.md`, `SUBMISSION.md`, `THIRD_PARTY.md`, `docs/hosting.md`

### Decisions

- Materialize and verify the committed regional graph inside Docker and before packaging. Runtime environment is `REMIEL_ROOT=/app`, `REMIEL_DATA_DIR=/app/data`, `REMIEL_MODELS_DIR=/app/models`; both entrypoint spellings are supported.
- The CLI at this base checks `$REMIEL_ROOT/geo/roads.geojson`. Docker links `/app/geo` to `/app/data/geo`; the source quick-start explicitly supplies the graph. Smoke exercises the fixture graph and the Docker default graph separately.
- Plain `docker build` uses lexical retrieval; local named context uses the complete verified cached BGE-M3 set when present, otherwise lexical. `FETCH_MODELS=1` opts into downloading pinned model files during the build. An existing cache file with incorrect size or SHA-256 fails staging.
- Read the S6 manifest roles directly. BGE-M3 and multilingual-e5-small plus the pinned PMTiles are release assets. The GGUF experiment and comparison models are outside the standard package. Ship the embedders' upstream notices. Use explicit `--apk` for a selected APK instead of auto-promoting the shared debug build.
- Stage locally, verify each staged manifest asset, include checksums for the archive and its contents, and enforce the 4,000,000,000-byte expanded limit. GitHub release assets split above 1,900,000,000 bytes. The user controls publication and visibility.

### Test results

- `npm.cmd ci --no-audit --no-fund` and `npm.cmd run ci` passed, including 14/14 package tests.
- `node tools/package/src/stage-assets.ts --out dist/assets --clean` verified 9 assets, 732,923,994 bytes. The Docker-only stage verified 4 assets, 586,779,294 bytes.
- `node tools/package/src/cli.ts build --assets dist/assets --out dist/release-draft --apk <shared-cache>/build/S7-ANDROID/remiel-debug.apk` at `d6fd4e8`: 51 payload files, 895,059,771 counted bytes and 895,081,757 actual extracted bytes including metadata. Graph 66,497,914 bytes, SHA-256 `d3c934d8cf06a6750b8a734c23c31c21b16e0a786ce777043f6faa8dd7318509`. Archive 579,203,078 bytes, SHA-256 `b7ba51f203880acc8ed0e1121d5c3c8f9c90053e0ca21754436c7a21e9a5b5ce`. Verified archive hash, extracted with `tar -xzf` into a clean directory, then `cli.ts verify` → `package OK`. Debug APK SHA-256 independently matches the S7 handoff.
- `cli.ts build --release --assets dist/assets --out dist/release-strict` at clean `d6fd4e8` rejects with one required-file error, `data/kb/places.jsonl`.
- Host T-001/Q-001 passed with `node --import ./tests/lib/no-network.mjs` and the sample graph. Host default graph lookup failed on this CLI revision. Explicit `--graph data/geo/roads.geojson` loaded 121,591 edges and processed all 34 input rows. The 34 synthetic validation inputs intentionally use a different graph.
- `node --test tests/acceptance/acceptance.test.ts` passed 42/42 black-box fixtures.
- `stage-assets.ts --target docker --cache dist/no-cache --out dist/assets-lexical --clean --allow-lexical` produced an empty model context and logged the lexical fallback.
- `python tools/eval/evaluate.py --split val --skip ask --out dist/val-assess.json`: 34/34 outputs; reproducible; macro-F1 level and micro-F1 factors 1.0; recall(red) 1.0, FPR(red) 0.0; measures unavailable. This was a host run on synthetic data.
- `docker info` first reported a missing Linux engine pipe, then `29.9.2 linux 12`. First image build reached dependency and model staging before BuildKit reported RPC EOF; C: had 183 MB free. Free space recovered to more than 90 GB. Retry could not reach the engine (HTTP 500 on `/_ping` followed by missing named pipe). `docker desktop status` cycled through `stopping` and `starting`. Docker image and container timings remain unverified.
- Official GitHub release and REST asset docs reconfirm <2 GiB/file, up to 1,000 assets, no total size/bandwidth limit, and read access for private downloads.

### Unfinished actions (29.11, superseded by "Open (30.11)")

- Verify the retried Docker image and the ТЗ smoke cases. Verify the lexical path and regional default graph.
- Rebuild or verify the full package after S5b lands `data/kb/places.jsonl` and record the final package commit/hash in the submission draft.
- The final APK, device results, QA outputs, final download URL, video and slides remain submission inputs.

### Next step

After MOBILE-INT delivers the final APK: `node tools/package/src/final-rebuild.ts --apk <apk>`. The 29.11 text below is history.

Run the Docker smoke checks when the engine is available, then build the strict package from the integrated checkout.

### Blockers

No current blockers. The 29.11 entries below are resolved except: GNU make unavailable (use Node/Python commands); no Git remote (user decision).

- Git master at `39c36a8` lacks `data/kb/places.jsonl`, though it exists on S5b's branch at `45a9f8d`. Strict packaging requires the tracked file.
- Docker Desktop engine unavailable after the first build interrupted. The retry got HTTP 500 and subsequent CLI probes found the engine pipe missing.
- GNU make is unavailable. Equivalent commands run through Node/npm/Python.
- No Git remote or published artifacts. Hosting and repository visibility remain user decisions.

### CONTRACT_REQUEST

- **Orchestrator** — Integrate the S5b knowledge base before strict packaging. If adding root npm scripts, wire `docker:assets` to `node tools/package/src/stage-assets.ts --target docker --out dist/assets-docker --clean --allow-lexical`, `docker:build` to the named context, `docker:test` to `node tools/package/src/docker-smoke.ts --image remiel`, and `package` to asset staging plus `node tools/package/src/cli.ts build --release --assets dist/assets`. The builder materializes the graph automatically.
- **ANDROID** — Confirm the submission APK path, SHA-256 and on-device results. The existing Debug APK is usable for preview packaging.
- **CORE** — Include `$REMIEL_DATA_DIR/geo/roads.geojson` in the default graph lookup. Docker includes a compatibility link and the host docs pass the graph by path.
