# S12 QA & Evaluation — progress

## Round 4, 30.11 19:27-19:36 (`agent/S12-QA-4`, from master `13812fd`)

### Current task
Compliance refresh of `tests/compliance_status.md` for master. Done.

### Changed files
`tests/compliance_status.md` (rewritten), `tools/eval/results/{assess_val.jsonl,assess_val.jsonl.calc.jsonl,answers_val.jsonl}` (refreshed; the answers calc sidecar is unchanged), `tools/eval/results/master_13812fd.summary.json` (new), this file.

### Decisions
- No product code or test edited. The red predict test is left for its owner.
- Ran the held-out test split once; only aggregates are recorded.
- Older `val.summary.json`, `test.summary.json`, review and diagnosis stay as history for `9d285fa`.
- Docker: existing image smoke only (the image predates today's changes); no rebuild, no adb actions beyond `adb devices`.

### Test results
Commands in `tests/compliance_status.md`. `npm run ci` exit 1 (382/383). Root tests 63/63. Mobile e2e 12/12. Val assess 46/46, val ask 81/81 (dev). Test ask 41/63 automatic, 0 -2. Docker smoke PASS (stale image). Freeze checks fail on the graph (val, test) and mitigations.csv (val) hashes.

### Unfinished actions
Item-level review of the new answers; Docker/package/APK re-measurement after the rebuild; device checks.

### Next step
Owners fix: THIRD_PARTY/README, `packages/predict/location/location.test.ts:63` (source strings of graph edges vs `data/geo/coverage.geojson`), then rebuild and rerun.

### Blockers
No phone; GNU make unavailable.

---

## History (round 3 and earlier)

Round 3 (`agent/S12-QA-3`, product snapshot `9d285fa`): froze a QA-only held-out
test split before opening current CLI outputs. `python tools/oracle/freeze_val.py
--split test --check` verified four files and the pinned KB. The split has 63
questions (21 each kk/ru/en), with 42 KB, 9 calculation and 12 refusal cases.
All 14 KB records are outside both train and val. Next: run test once, review
val item by item, and publish the val diagnosis and aggregate test metrics.

Original branch `agent/S12-QA` (from master 1ee6ddb). Previous handoff on `t3/d38e4048` at 39c36a8. Resumed 30.11 on `agent/S12-QA-2` and fast-forwarded to product snapshot 98f8210.

## Val freeze notice for S6-AI, CORE and REL
`data/manifests/val_freeze.json` records SHA-256 for the held-out inputs and gold. Use only `data/qa_train.jsonl` and `data/qa_labels/train.gold.jsonl` for tuning. Evaluate on the 81 frozen questions (27 each kk/ru/en, 27 unavailable). KB snapshot used to derive the gold is `45a9f8d:data/kb/places.jsonl`. Use that byte-identical KB for direct metric comparisons and record the hash of any newer KB separately.

## 1. Current task
Completed held-out scoring, the `--lexical` comparison, the competition matrix and offline Docker/resource checks. Owner-stream defects have independent black-box reproductions. Freeze and gold are unchanged.

## 2. Changed files
- This handoff: `tests/compliance_status.md` (all CM-01…52 and requirements cross-references), `tests/contract/cli_contract.test.ts`, `tests/parity/parity.test.ts`, `tools/eval/adjudicate.py`, `tools/eval/test_adjudicate.py`, `tools/eval/docker_cli.py`, `tools/eval/results/{assess_val.jsonl,answers_val.jsonl,*.calc.jsonl,answers_val.review.json}`.
- `tests/acceptance/` — `build_fixtures.py` (42 cases: AT-01…AT-18 + EX-01…EX-09), `fixtures/`, `golden/` (ТЗ JSON verbatim, `extract_golden.py`), `acceptance.test.ts`
- `tests/lib/` (`cli.ts`, `match.ts`, `schema.ts`, `no-network.mjs`), `tests/contract/`, `tests/isolation/`, `tests/parity/`
- `tools/oracle/` — `oracle/{graph,sun,assess}.py`, `run_oracle.py`, `test_oracle.py`, `make_synthetic.py`, `make_datasets.py`, `review_dump.py`
- `tools/eval/` — `evaluate.py`, `metrics.py`, `test_metrics.py`
- `data/trips_{train,val}.jsonl`, `data/trips_labels/` (+ `manual_review.md`), `data/trips_graphs/synthetic.geojson`
- `tools/oracle/{make_region,make_qa,qa_bank,freeze_val}.py`, `data/trips_labels/region_manual_review.md`, `data/qa_{train,val}.jsonl`, `data/qa_labels/`, `data/manifests/val_freeze.json`

## 3. Decisions
- Adjudicated all 81 answers as the QA agent. Generic or mislabelled refusals count as incomplete (0). One off-topic but sourced description was marked 0 after automatic screening assigned −2 based on the abstention flag. The review verifies answer, gold and calculation file hashes. It can be reused for both CLI configurations and Docker because their answer and calculation bytes match.
- `--lexical` is the product's existing keyword mode without dense. Report the comparison as the observed effect of that switch with pinned KB. No separate dense-index rebuild or inference attribution claim. Keep held-out findings with QA/orchestration, and use only the independent contract questions for owner repros.
- The headless parity API accepts questions, graph and trips. Its test now passes an explicit empty KB to the CLI so the two calls use the same inputs. The actual app engine and CLI parity suite continues to use matching packaged inputs.
- Independence: sources are the ТЗ, `docs/requirements.md`, compliance matrix, ADR-003/004/005 and `packages/contracts` (+ public `data/` files and other streams' progress files). No implementation code is read.
- Fixtures and oracle use the canonical names of `competition.ts` v1 (CORE d2ab009, read with `git show`; not merged into this branch yet). All 55 non-AT-14 fixture trips, all fixture graphs and all dataset trips validate against CORE's schemas (the only 2 errors are the two intentionally incomplete trips).
- Fixture expectations were written by hand first; the oracle is tested against them.
- Dataset: 96 synthetic trips (56 designed boundary scenarios with a declared intent that generation asserts + 40 seeded mixed), train 62 / val 34; every factor in ≥ 2 val trips. 16 labels re-computed by hand (AI review, not human).
- Added 25 scenarios on the real pinned region graph (train 13 / val 12), covering ten factors, with separate review of 17. Scenario dates, weather, stops and consumables are assumptions. Coverage is inferred. The graph has no confirmed 4WD-required edges, and permit-zone status on candidate routes needs separate source verification.
- Ask: 171 questions (57 per language), 51 full refusals, 27 calculation or mixed questions. Parallel phrasings of a topic stay in one split. Gold points to dated KB fields, oracle route and NOAA calculations, or unavailable facts. Authorship and language checking are by the QA agent.
- Competition mitigation gold derives codes from the catalogue with the departure vs refuel distinction. Parameter is absent as allowed by the public contract and illustrated in T-001. Metrics still compare the full tuple including parameter.

## 4. Test results

30.11 resume (full commands and conditions in `tests/compliance_status.md`):
- `npm ci`, `node tools/data/geo/materialize.ts`, `python tools/oracle/freeze_val.py --check`: install OK, graph SHA-256 verified, all seven freeze files and pinned KB verified.
- `python tools/eval/evaluate.py --split val --cli 'node apps/cli/src/main.ts' --region-graph data/geo/roads.geojson --out .cache/qa-main/results.json --artifacts-dir .cache/qa-main`: 46/46 trip records match oracle. Macro-F1, factors/mitigations micro-F1 and recall(red) 1.0, FPR(red) 0, segments 76/76. Two byte-identical runs, including calc.
- Same evaluator with `--skip assess --lexical --out .cache/qa-lexical/results.json --artifacts-dir .cache/qa-lexical`: answer JSONL and sidecar byte-identical to default with local model configured.
- `python tools/eval/adjudicate.py tools/eval/results/answers_val.jsonl tools/eval/results/answers_val.review.json`: +1/0/−2 = 22/59/0, mean kk 0.3704 / ru 0.1852 / en 0.2593. Same for `.cache/qa-lexical/answers_val.jsonl` and Docker. Refusal P/R 0.4127 / 0.9630 and citations 18/18 resolve. Default English distance repro for F-02 now honors the explicit node and agrees with oracle.
- `node tools/package/src/docker-smoke.ts --image 66125456f3b3`: PASS after retry. Full val in image with network disabled, 4 CPUs and 8 GB matched all four host JSONL files. First successful Docker val worst batch 0.4129 s/trip, 0.1161 s/question.
- `python tools/eval/evaluate.py --split val --cli 'python tools/eval/docker_cli.py 66125456f3b3' --region-graph data/geo/roads.geojson --workdir .cache/qa-docker-confirm-work --out .cache/qa-docker-confirm/results.json --artifacts-dir .cache/qa-docker-confirm`: repeated on the same image, worst batch 0.2860 s/trip and 0.0996 s/question. Replayed the same review against the container artifacts.
- With `$env:REMIEL_MOBILE_BUNDLE='apps/cli/test/parity-bundle.ts'`, `node --test --test-concurrency=1 'tests/**/*.test.ts'` exited 0: 60 pass, 3 TODO owner defects, 0 fail. Matrix coverage: 52/52 rows, with 28 pass, 21 partial and 3 fail.
- `npm run ci`: exit 0. `npm run test:e2e -w @remiel/mobile`: 8 pass. `node --test --test-concurrency=1 apps/mobile/src/tests/engine.test.ts apps/mobile/src/tests/parity.test.ts`: 11 pass.
- `python -m unittest discover -s tools/oracle -p 'test_*.py'` and `python -m unittest discover -s tools/eval -p 'test_*.py'`: 4 and 6 pass.

Earlier results (29.11 19:19):
- `python -m unittest discover -s tools/oracle -p "test_*.py"` → 4 OK (oracle = every assess fixture; router = brute force on random graphs incl. zero-length edges and ties; NOAA sanity: Aktau 28.11 sunrise 08:45, sunset 18:00).
- `python -m unittest discover -s tools/eval -p "test_*.py"` → 5 OK.
- `python tools/eval/evaluate.py --split val --oracle --skip ask` → all metrics 1.0 (harness self-check only, NOT a product metric).
- `node --test --test-concurrency=1 "tests/**/*.test.ts"` → 55 pass, 0 fail, mobile suite needs its bundle flag. F-01 closed on the black box: AT-01 / AT-02 pass verbatim.
- `REMIEL_MOBILE_BUNDLE=apps/cli/test/parity-bundle.ts node --test tests/parity/parity.test.ts` → 1 pass, byte parity across CLI and the published headless bundle.
- `python tools/eval/evaluate.py --split val --kb <45a9f8d snapshot>` → assess 46/46 levels, factors and mitigations match oracle, recall(red) 1.0, FPR(red) 0, segments 76/76. Worst batch 0.2496 s/trip, ask 0.1327 s/question. Both runs byte-identical, including calc sidecars. Ask metrics undergoing adjudication.

## 5. Unfinished actions
S6-AI owns the ask contract issues below. REL and orchestration own the final archive, README and submission evidence. Android airplane-mode/SMS verification and human review remain open.

## 6. Next step
After the owner branches integrate, rerun the commands in `tests/compliance_status.md` for the release candidate, compare the frozen val, refresh the output files and review, and remove TODO markers once the independent regressions pass.

## 7. Blockers
- The evaluation pins the `45a9f8d` KB. The current release candidate's KB has a different hash and has 349 records. Keep the two measurements distinct.
- Docker Desktop returned a transient HTTP 502, resolved by retry. `adb devices -l` showed no Android devices. GNU Make is absent from this Windows shell. A draft package from `b395627` passed `verify` and declares 895,059,840 counted bytes. The final package and publication are pending.

## Findings

### F-01 (resolved) — literal ADR-005 and verbatim T-001
- The verbatim T-001 input (`references/official_case.txt`, JSON of §5.1; identical copy in `tests/acceptance/golden/T-001.input.json`) has **no** keys for point types, parkings, fuel stations, permit zones or sacred points. The ТЗ expects `red` for it, and says «Заправок нет. … Остальные условия факторов не вызывают.»
- `progress/S4-RISK.md` (5a63091) says T-001 is exercised "using explicit values for those categories" and asks to pad AT-01/02 while preserving "the literal missing-data case for the printed input". If that reaches the CLI, **the jury's first control case returns `insufficient_data`**.
- CORE's `trip.schema.json` already states "fuel_stations: Absent = none (T-001)".
- Required rule (used by oracle and fixtures): for collections absent from the T-001 JSON (point types, parkings, fuel stations, permit zones, sacred points) an **absent key means none**; an explicit `null` means missing. Mandatory values are the ones present in T-001.
- Verified at 39c36a8: `node --test tests/acceptance/acceptance.test.ts`, AT-01 and AT-02 pass.

### F-02 (resolved for the reported repro at 98f8210) — ask overrides an explicit destination and returns the wrong route
- At `39c36a8`, run `safetrip ask --no-dense --questions <one-row.jsonl> --graph data/geo/roads.geojson --kb <45a9f8d places.jsonl> --out <out.jsonl>` with the exact frozen row `QA-calc-distance-07-en` from `data/qa_val.jsonl`.
- The row sets `context.node=7286834630`, `context.target=521833056`, and asks “how many km left and how long to drive”. Expected Beineu → Shetpe, 308.5 km / 309 min from the independent directed-path sums. Actual answer 221.5 km / 222 min. The referenced calculation records `to=2521390405`.
- Repeat with an empty KB: the same question and graph now produce `to=521833056`, 308.5 km / 309 min. This isolates the destination change to behavior triggered by the KB. Score −2 for the wrong destination. Request: honor the explicit graph node `context.target` when resolving a calculation.

### F-03 (S6-AI) — partial Wi-Fi questions and generic refusals
- Filter frozen val to `QA-calc-partial-{kk,ru,en}` and use the command from F-02. Correct route values but no language names the missing Wi-Fi password. The Russian answer omits the second clause, while English names mobile coverage and Kazakh names price.
- For an answerable KB repro, filter to `QA-kb-beket-ata-description-en`. The KB contains `kb:place:beket-ata#description`. A correct answer cites that field and identifies the rock-cut mosque. CLI abstains with “which information is being requested”. Filter to `QA-visitors-yesterday-en` for an unavailable fact. Expected a refusal naming yesterday’s visitor count, but CLI gives the same generic phrase.

### Regional input corrected before freeze
- Initial `RG-ybykty-camp-scenario` omitted parking coordinates. CLI returned `insufficient_data` with `parkings[0].coordinates` while oracle expected yellow. ТЗ L149 explicitly includes parking coordinates. Added the published node coordinates to the scenario before freezing. The completed row matches the oracle.

### Open ambiguities (kept out of the gold data; CORE should document its choice)
1. Stop at the day's start node (DEF-17 adds dwell "after arrival"; the start has no arrival).
2. Sacred point on the node shared by the end of day N and the start of day N+1: one occurrence or two.
3. Available fuel station at the trip's start node: refuel at once or use `fuel_fraction`.
4. Arrival later than the `next_sunrise_at` of the supplied window.
5. Re-entering one permit zone on a later day.

## 8. CONTRACT_REQUEST
- S6-AI: use the independent regression command `node --test --test-name-pattern='mixed question|unavailable road conditions|unrelated personal question' tests/contract/cli_contract.test.ts`. The partial sunset answer mislabels missing Wi-Fi credentials as private contacts. A road-condition question gets a generic refusal and cites no requested field. A question unrelated to the KB description gets `abstained=false` with the place description. Name the missing fact, preserve the valid partial calculation, and abstain when no requested part can be sourced. Keep frozen val out of owner tuning.
- S13-REL / orchestration: include the adjudicated held-out scores, benchmark conditions and links to `tools/eval/results` in the final README and submission. Final package manifest, presentation, and access evidence are outstanding. First offline image smoke reported missing KB; the retried pinned image includes KB and reproduced all held-out outputs.
- S1-CORE: none for names (adopted v1). Please keep factor location of `sacred_site_rules` = node id, `cliff_camp` = parking id, `permit_required` = zone id (edge id for a `restricted` edge without a listed zone), `long_drive` = `day-<n>`.
- S4-RISK: mitigation `parameter` semantics are not documented in `data/mitigations.csv` (column names a parameter kind only). Please document value and unit per code so gold keys `(trip_id, code, parameter)` can be derived independently.
- CORE / contracts: Parking coordinates are mandatory when a parking is supplied (ТЗ L149 and CLI). Consider marking the field required in `trip.schema.json`.
