## Current task

Stream S5a DATA-GEO. Resumed by Claude on 2026-11-29 (~18:30 UTC+5) after the Codex quota ran out, on branch `t3/841acdae`. Graph v1, layers, POIs, tiles and docs are published. The stream is complete apart from merge and consumer wiring.

## Changed files

- `packages/contracts/src/geo.ts`: edge provenance, compact `provenance_ref` / `provenance_profiles`, layer types.
- `tools/data/geo/`: `build_geo.py`, `roads.py`, `layers.py`, `geo_common.py`, `compact.py` (new), `publish.py` (new), `materialize.ts` (new), `verify_geo.py`, `test_geo.py`, `import_opencellid.py`, `restricted_rules.json`, `requirements.lock`, `README.md`.
- `data/geo/`: `roads.geojson.gz`, `sor`, `coverage`, `cliffs`, `restricted`, `region`, `poi_{fuel,settlements,water,medical,sacred}` (.geojson), `connectivity.json`, `turn_restrictions.json`, `geo-build.json`, `.gitignore`, `.gitattributes`.
- `data/manifests/geo.json`, `docs/data_provenance.md` (geo and tile rows, POI row), `docs/opencellid.md` (unchanged in this session).

## Decisions

- Input: Geofabrik `kazakhstan-261127.osm.pbf` (data through 2026-11-27T21:21:21Z), SHA-256 `c44d962812f684e0d23af6fe64ce9e7b448741aa42bb9f91e12b68c57eb50d2f`, clipped to OSM relation 215686 (KZ-47).
- The first full graph was 369 MB because every edge repeated 15 evidence records. Published form stores identical records once (`provenance_profiles`), simplifies drawn lines by about 5 m after lengths and layers are computed, and omits empty optional properties: 66.5 MB, gzip 4.32 MB (under the 5 MB git limit), so the default graph ships in the repo.
- `data/geo/roads.geojson` is gitignored and unpacked by `node tools/data/geo/materialize.ts` (node built-ins only, offline, SHA-256 check). It is not declared as a manifest `asset`: a URL-less docker asset would break plain `docker build`.
- PMTiles is a manifest asset with target `tiles` (`tiles/mangystau.pmtiles`, cache `build/geo/mangystau.pmtiles`, Protomaps build 20261128, z0-14).
- Coverage is a settlement-buffer proxy (`inferred`, low). OpenCelliD stays optional, local and separate (CC BY-SA 4.0).
- Sor polygons come only from OSM geometry (18 candidates, `inferred`, low). No hand-drawn polygons. Border-zone and Karynzharyk descent polygons are not included: no verifiable geometry source.
- Competition booleans are projections. `requires_4wd`, `sor`, `restricted` = false can mean unknown; the profile status is the truth.

## Test results (2026-11-29, UTC+5)

- `<venv>/python -W ignore -m unittest discover -s tools/data/geo` → `Ran 7 tests ... OK` (venv: `.cache/build/geo/venv`, from `requirements.lock`).
- `build_geo.py --pbf .cache/osm/kazakhstan-261127.osm.pbf --output .cache/build/geo` and again with `--output .cache/build/geo/run2` → `cmp` identical for all 14 files; `roads.geojson` SHA-256 `d3c934d8cf06a6750b8a734c23c31c21b16e0a786ce777043f6faa8dd7318509`, `geo-build.json` `83fd53fe3735b9f747ef61ab33c96ef1e677a4ca54500a61dc4da02fccb24e1d`. About 6 min per build.
- `verify_geo.py --pbf ... --build .cache/build/geo` → `{"edges": 121591, "nodes": 43433, "source_edges_checked": 20, "surface_status": {"inferred": 114697, "observed": 6894}, "surfaces": {"asphalt": 37295, "dirt": 78682, "gravel": 4502, "offroad": 1112}}`.
- CORE `parseGraph` (main checkout) on the published graph, one run: 121591 edges, 43433 nodes, 0 unknown lengths, 0 nodes without coordinates, 0 warnings, 7.7 s, RSS 494 MB (other agents were running; not a benchmark).
- `connectivity.json`: 68 weak components, largest 43147 nodes. Directed from the Aktau node: 43143 reachable, 43145 can reach it.
- Shortest-by-length sanity routes from Aktau node `1975554977` (settlement POI snapped to nearest node): Zhanaozen `5280310121` 149.2 km; Shetpe `521833056` 122.4 km; Beineu `7286834630` 428.2 km; Fort-Shevchenko `2362845275` 139.6 km; Kuryk `6344980407` 71.1 km; Senek `11185340267` 198.4 km; Akshukur `11176055189` 23.1 km.
- True flags (directed edges): offroad 1112, requires_4wd 0, high_clearance 2622, no_coverage 49825, open_terrain 66955, sor 60, restricted 58, permit_required 56.
- `tsc -p packages/contracts/tsconfig.json --noEmit` → exit 0.
- `node tools/data/geo/materialize.ts` → `ok data/geo/roads.geojson (66497914 bytes ...)`.
- `pmtiles.exe verify mangystau.pmtiles` → passed; 10752684 bytes, SHA-256 `26e115262285e2a0ca2e3b1a22d760faf4f0b6f5ec12f31a34b8170d21460fdc`.

## Unfinished actions

- OpenCelliD importer is covered by a synthetic unit test only; no real export was downloaded (needs the user's token; non-blocking).
- Consumers: see CONTRACT_REQUEST. Docker build and release packaging with the graph were not run by this stream.
- Turn restrictions (80) are published but no consumer applies them yet.

## Next step

Orchestrator: merge, then `node tools/data/geo/materialize.ts` in the main checkout. GRAPH can run the regional benchmark on `.cache/build/geo/roads.geojson`.

## Blockers

None.

## CONTRACT_REQUEST

- CORE (CLI): default graph is `$REMIEL_DATA_DIR/geo/roads.geojson`. If absent, either read `roads.geojson.gz` with `node:zlib` or fail with a hint to run `materialize.ts`.
- REL: run `node tools/data/geo/materialize.ts` before `docker build` and `npm run package` (the Docker context copies `data/`), or copy the script into the image and run `node tools/data/geo/materialize.ts /app` after `data/` is copied. `package.config.json` requires `data/geo/roads.geojson`. A fresh clone built without this step has no default graph.
- UI / ANDROID: copy `.cache/build/geo/mangystau.pmtiles` to the bundled `tiles/mangystau.pmtiles`; show "© OpenStreetMap contributors".
- CORE / RISK / AI: on the regional graph `requires_4wd` is false on every edge only because OSM has no `4wd_only` tags here. User-facing text must not state that a car is suitable; read `provenance_profiles[provenance_ref].requires_4wd.status` (`unknown`). Same for `sor` and `restricted`.
- DATA-KB: POIs are in `data/geo/poi_*.geojson` (fuel 89, settlements 171, water 36, medical 80, sacred 62); they carry no graph `node_id`.
