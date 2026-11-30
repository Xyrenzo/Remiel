## Current task

**Round 2 (30.11, branch `agent/COVERAGE-3`): done.** Resumed after two Codex runs died. Added cited place-level service reports to the model and the `@remiel/coverage` observed-signal package. Round 1 notes follow in each section.

Update Mangystau's regional cellular coverage estimate in response to real-device feedback on the Aktau → Beket-Ata trip. Build and validate the model from pinned public sources and keep coverage evidence identifiable.

## Changed files

Round 2: `tools/data/geo/{reported_coverage.py,build_geo.py,mobile_coverage.py,test_geo.py,README.md}`, `data/geo/sources/reported_coverage.json`, `data/geo/{coverage.geojson,roads.geojson.gz,geo-build.json,connectivity.json}`, `data/manifests/geo.json`, `packages/coverage/**`, `.gitignore`, `.dockerignore`, `package-lock.json`, `README.md` (one line), `docs/data_provenance.md`.

- `tools/data/geo/build_geo.py`, `layers.py`, `mobile_coverage.py`, `coverage_terrain.py`, `import_opencellid.py`, `publish.py`, `test_geo.py`.
- `data/geo/coverage.geojson`, `roads.geojson.gz`, `geo-build.json`, `connectivity.json`, `data/manifests/geo.json`.
- `README.md`, `tools/data/geo/README.md`, `docs/data_provenance.md`, `docs/opencellid.md`.

## Decisions

Round 2:
- 37 reports (36 anchored to an OSM node, 1 unresolved: two places named Tolep). Quotes were cut from pages fetched with curl on 2026-11-30. Sources are 2020-2025 publications: Beeline material and an interview on Lada.kz, the Mangystau akimat (gov.kz), inAktau citing the district akimat, and Lada.kz citing the regional digital department. They are claims, not measurements, and some are old.
- Each report is a 500 m vicinity of the named OSM object (model assumption). An edge loses `no_coverage` only when at least half of it is inside the model plus vicinities. No road corridor is added; announced works are listed under `excluded`. I did not find the "August 2026 regional audit" mentioned in the previous agent's note, so it is not cited. The highway programme exclusion cites Bizmedia 2026-09-12 (planned for end of 2026 / 2027).
- Dropped the WIP's extra name-key filter in the PBF scan: every anchor already has a key in the existing filter, and widening it could change other layers.
- Observed layer: only `networkType: none` means no signal; level 0 is ambiguous. Match <= 50 m with GPS accuracy <= 50 m; samples near two different roads (within 10 m) are dropped. One sample stands for 250 m each way; a state needs >= 50% of the edge; newer readings replace older ones at the same place. All thresholds are unvalidated engineering assumptions.
- `.gitignore` (`coverage/`) hid the new package and `.dockerignore` (`**/coverage`) would have removed it from the Docker context while the lockfile lists the workspace. Both now have a `!packages/coverage` exception.

- Keep the 10/5 km settlement proxy for sparse areas and supplement it with OSM communication structures from the pinned Geofabrik snapshot. Distinguish mobile-specific tags, named operators and generic structures. Use measured road geometry before simplification for the existing half-length projection.
- Use the Copernicus tile cache from MAP-TERRAIN for an optional first-shadow estimate around mapped OSM tower locations. OpenCelliD positions are estimates of logical cells, so their radial footprints use observation range or a radio-specific default.
- Checked two CC BY-SA 4.0 mirrors from 2026. The [yuiseki 2026-10-06 world snapshot](https://huggingface.co/datasets/yuiseki/opencellid/tree/82e4acdb5ea93250ea6128ce08c03a4ca8870c88/raw/2026-10-06) SHA-256 `6ce8d77f1b421aa76ff9aafb7887043e4bbebbc6bdab5edcdf8a3d6cabd48c89` had 44,892 MCC 401 rows and zero close enough to intersect Mangystau. The [Treadstone 2026-11 country export](https://github.com/NorthveilSystems/treadstone-celldata/releases/download/2026-11/401.csv.gz) SHA-256 `3fbdf9892978658214980fb017e0e80a831de66716beb85025e5e3df83961fa6` had 48,380 MCC 401 rows and zero close enough to intersect. The [UN Smart Maps archive](https://source.coop/smartmaps/opencellid) contained ten MCC 401 points in the regional extract. Five had at least two samples. All ten were last observed in 2023, so the archive is useful for import verification and too old for the released model.
- Reviewed public maps from [Kcell](https://static.kcell.kz/files/new_investors/Annual_Report_2025_ru.pdf), [Beeline KZ](https://beeline.kz/ru/map), [Tele2](https://tele2.kz/new/ru/map) and [Altel](https://altel.kz/new/ru/map). No open distribution license for their coverage geometry was verified.
- Released model uses 116 settlement proxies and 32 mapped OSM communication structures (1 mobile-tagged, 1 named mobile operator, 30 generic). The build sampled 13 traceable GLO-30 tiles from MAP-TERRAIN. It applied terrain shadowing to 30 of 32 structures and kept radial outlines for two with incomplete sampled values. The packed graph and every input tile have sizes and SHA-256 in `data/manifests/geo.json`. All areas are inferred at low confidence. Real carrier availability can differ in either direction.

## Test results

Round 2 (all run on 30.11):
- `python -W ignore -m unittest discover -s tools/data/geo` -> 14 passed.
- `build_geo.py --dem ... --no-reports` -> graph SHA-256 `23717bef...e2c7`, identical to the round 1 published graph. With reports -> `31dbab27babef9a936ebc3642b939cf8d41271a945ba83517e328c064e5a9ceb`; a second build gave a byte-identical `geo-build.json`. `verify_geo.py` exit 0.
- All-edge comparison: geometry and all properties except `no_coverage`/`provenance_ref` identical; 60 directed edges (16.428 km) changed true -> false, none the other way (Man-Ata 34, Usak 22, Otpan-tau 4). Beket-Ata: the mosque report does not lift the 8.895 km approach track `1384576139_0`. Trunk edge `1434143805_1_f` (about 2.1 km from the OSM pass node) stays flagged.
- Routes, covered share by length, shortest route, same edges before/after (`.cache/build/COVERAGE/coverage-routes.mjs`, output `r2/routes.jsonl`):

| From Aktau to | km | Before round 1 | Round 1 | Round 2 | Longest modelled gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Zhanaozen | 149.241 | 28.425% | 30.896% | **30.896%** | 53.530 km |
| Beket-Ata parking | 275.757 | 22.273% | 23.610% | **23.610%** | 104.677 km |

  The reports do not change either route. Region-wide covered trunk share rose 25.352% -> 25.426%. Better route figures need cell observations or on-road signal logs; the radius was not tuned to raise them.
- `data/geo/roads.geojson.gz` 4,325,876 bytes (<= 5,000,000). `coverage.geojson` 518,033 bytes (was 399,976). Sources file 38,680 bytes (<= 300,000).
- `node tools/data/geo/materialize.ts` ok; `node --test --test-concurrency=1 "tests/**/*.test.ts"` -> 61/61. `git diff --exit-code 40f5ef7 -- tests data/trips_val.jsonl data/trips_labels data/trips_graphs` -> no changes (42 fixture directories).
- `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` -> macro-F1(level), micro-F1(factors), micro-F1(mitigations) 1.0000; segments 76/76; 12/12 and 34/34 reproducible.
- `npm run test --workspace @remiel/coverage` -> 9/9; `npm run typecheck` printed no errors. Speed check on the regional graph with 3000 synthetic on-road samples: layer 1.5 s, override 92 ms on this PC (not measured on a phone).
- Not run: Docker build (REL only), anything on a device.

- Baseline `node --test --test-concurrency=1 "tests/**/*.test.ts"` → 61 passed.
- Baseline `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` → 12/12 region and 34/34 synthetic outputs reproducible, all three F1 scores 1.0000, 76/76 segments, 0 mismatching trips. Report and artifacts in shared `.cache/build/COVERAGE`.
- `python -W ignore -m unittest discover -s tools/data/geo -v` in the geo venv → 11 passed.
- `python tools/data/geo/build_geo.py --pbf <pinned-pbf> --cells <archival-csv> --output <archive-test>` → parsed the ten historical UN Smart Maps observations, kept five, emitted the separate attributed CC BY-SA layer and recorded OpenCelliD as a graph evidence source. These footprints were wholly redundant for the graph's edge flags. Validation extract SHA-256 `83d79b05e30552606e5dcd29a867c0ed83a519771cad0653572157b776a4c98d`, decoded CSV SHA-256 `2dfc52b3a46e3cf770f5e610617cb9b6395310195539fd517bf22ac42da6def7`. The credential-based downloader was exercised with mocked HTTPS responses.
- `python tools/data/geo/build_geo.py --pbf <pinned-pbf> --output <osm-only>` → finished with no token, cells, or DEM. Graph SHA-256 `d52da976b0576004e23404c9e65b8f58fd73a1da2e80133be9703bff673ddccb`.
- `python tools/data/geo/build_geo.py --pbf <pinned-pbf> --dem <shared>/build/geo/terrain/dem --output <with-dem>` → 121,591 directed edges and 43,433 nodes. Published with `python tools/data/geo/publish.py --build <with-dem>` and verified with `node tools/data/geo/materialize.ts`. Unpacked graph SHA-256 `23717bef922685b86bc1d279c3998960f25b1c5e0a2b873ff39f39d48e34e2c7`. Gzip is **4,325,292 bytes**, below 5,000,000. Coverage layer is 399,976 bytes.
- A second build with the same PBF and DEM in `repeat/` produced the same `geo-build.json` and output checksums. Geo-build manifest SHA-256 `6b6a310087ecdc158cb62498b2a9081c9fb0810348370b2cd21e2a23f36ed4b6`.
- `python -W ignore tools/data/geo/verify_geo.py --pbf <pinned-pbf> --build <with-dem>` with `PYTHONIOENCODING=utf-8` → manifest hashes and all graph invariants passed, 20 sampled edges checked against their source ways. An all-edge comparison against the baseline verified the geometry, topology and other edge properties and evidence. The number of edges with `no_coverage=true` fell from 49,825 to 48,415. Exactly 1,410 flags changed from true to false.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"` after publication → 61 passed. `git diff --exit-code d4b7559 -- tests data/trips_val.jsonl data/trips_labels data/trips_graphs` → no changes, including the 42 acceptance fixture directories.
- `python tools/eval/evaluate.py --split val --skip ask --cli "node apps/cli/src/main.ts" --region-graph data/geo/roads.geojson` → 12/12 region and 34/34 synthetic outputs, reproducible. Macro-F1(level), micro-F1(factors), and micro-F1(mitigations) all 1.0000. Segment tolerance passed 76/76. Six regional outputs changed in source provenance for factors. Coverage gap boundaries and metrics, levels, factor identities and mitigations stayed the same.

### Route and highway checks

Shortest-distance paths from the CLI's production graph reader and router. The before, no-DEM and published runs traversed identical directed edges. Covered distance sums `length_km` for edges with `no_coverage=false`, divided by total route length. Endpoints are the KB's road graph snaps for Aktau `1975554977`, Zhanaozen `5280310121` and Beket-Ata parking `12819217452`.

| From Aktau to | Road km | Before | Towers without DEM | Published | Longest modeled gap, before and after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Zhanaozen | 149.241 | 28.425% (42.422 km) | 31.608% | 30.896% (46.109 km) | 53.530 km |
| Beket-Ata parking | 275.757 | 22.273% (61.420 km) | 23.996% | 23.610% (65.107 km) | 104.677 km |

The first flagged edge on both paths moved from 13.720 km outside the Aktau start node (secondary `42031489_3_r`) to 17.407 km (primary `793222891_5_r`). The shared trunk portion remains 13.435% covered by distance and the shared primary portion increased from 57.408% to 83.014%. Region-wide covered shares for trunk, primary and secondary roads rose from 22.342%, 33.260%, and 34.649% to 25.352%, 35.428%, and 35.112%, respectively. Adjacent edges at the Aktau, Zhetybay, Zhanaozen, Shetpe, Senek and Kuryk snaps were all inside the estimate. Adjacent edges at Shopan-Ata and Beket-Ata parking remained outside it. Results are model spot checks. The Beket-Ata approach lacks usable recent cell observations.

Man-Ata pass is an example of missing coverage evidence. The Atyrau → Aktau trunk edge `1434143805_1_f`, 21.35 m from the published pass coordinate, is still flagged. The regional akimat reported a Kcell 4G station at the pass. Lada.kz also reported in 2024 that Beeline connected Beket-Ata mosque. These reports identify locations where the model may miss real service. Neither report supplies a verified transmitter coordinate or the covered road geometry. [Akimat](https://www.gov.kz/org/mangystau/press/news/details/968186?lang=ru) · [QazaqTech pass coordinate](https://qazaqtech.com/assets/pdf/1_Raspolozhenie_obektov_SGU_QT_v_Atyrauskoi%CC%86_i_Mangistauskoi%CC%86_oblastyah.pdf) · [Lada.kz](https://www.lada.kz/aktau_news/society/120174-radiofobiya-v-aktau-zamedlyaet-razvitie-mobilnoy-svyazi-v-14-mikrorayonah.html)

The comparison script, eval JSON, calculation sidecars and build logs are in the shared `.cache/build/COVERAGE/`.

## Unfinished actions

Round 2: no Android signal logger exists yet (native bridge + UI belong to ANDROID / MOBILE-UX; integration note in `packages/coverage/README.md`). `contracts/geo.ts` `GeoCoverageProperties.model` does not list `osm_tower` / `reported_place_vicinity`.

- Check a live authenticated OpenCelliD download when a token is available. Neither verified 2026 snapshot had qualifying cell observations near the region.

## Next step

Orchestrator: merge `agent/COVERAGE-3`, run `node tools/data/geo/materialize.ts`. REL: confirm `docker build` with the new workspace. MOBILE-UX: follow the package README.

Orchestrator can merge `agent/COVERAGE` and materialize the graph for release packaging. Rebuild with a dated Kazakhstan export if the official source supplies Mangystau observations.

## Blockers

- No `OPENCELLID_TOKEN` and no usable regional rows in the verified 2026 public snapshots. Continue with the pinned OSM and Copernicus inputs.

## CONTRACT_REQUEST

- S12-QA: `data/manifests/val_freeze.json` pins the old graph SHA-256 `d3c934d8cf06a6750b8a734c23c31c21b16e0a786ce777043f6faa8dd7318509`. Record the candidate graph SHA-256 `23717bef922685b86bc1d279c3998960f25b1c5e0a2b873ff39f39d48e34e2c7` if QA promotes this graph. Provenance changed on six region trips. Existing gold labels passed the val run and were kept byte-identical.
- Round 2: the graph SHA-256 is now `31dbab27babef9a936ebc3642b939cf8d41271a945ba83517e328c064e5a9ceb` (supersedes `23717bef...`).
- MOBILE-UX / ANDROID: add `@remiel/coverage` to the app and provide signal samples (network type, `SignalStrength` level, operator, GPS fix).
- DATA-GEO contract: extend `GeoCoverageProperties.model`.
