## Current task

Offline hillshade, contours, EOX 2016 satellite and topo style for the device-feedback release. Done (resumed on 30.11 10:08 on branch `agent/MAP-TERRAIN-2` after the first agent died on a provider error).

## Changed files

- `tools/data/geo/build_terrain.py`, `terrain_sources.py`, `terrain_tiles.py`, `terrain_satellite.py`, `verify_terrain.py`, `refresh_topo_pois.py`, `requirements-terrain.lock`, `README.md`.
- `apps/mobile/public/map/style-topo.json`.
- `data/manifests/basemap.json`, `tools/package/package.config.json` (the four tiles are now `requiredFiles`).
- `docs/data_provenance.md`, `THIRD_PARTY.md`.

## Decisions

- Copernicus AWS GLO-30 Public 2021, 47 source COGs (one cell of the padded bbox is absent from the public catalog).
- Hillshade: lossless WebP, alpha rounded in steps of 4/255. z6-13 region-wide, z14 at key sites. 326,333,049 bytes (first version was 1,295,021,348), so z13 stays region-wide.
- Satellite: EOX `s2cloudless_3857` (2016). z6-12 region-wide, z13-14 at 11 key sites. Serial cached WMS requests.
- The WMS answers some JPEG requests with an RGBA PNG (the failing block had 2,048 non-opaque pixels, minimum alpha 191). Such answers are accepted if at least 99% of pixels are fully opaque.
- Licence rechecked on 30.11: the WMS GetCapabilities abstract of `s2cloudless_3857` says 2016, CC BY 4.0; the FAQ says the same. EOX's license / license-legal pages describe the paid licence and do not carve out 2016. Recorded in `docs/data_provenance.md`.
- The 2016 mosaic has residual cloud and haze, most visibly at Bozzhyra (already at z12).
- Basemap budget in the build script: 1,600,000,000 bytes.

## Artifacts (`C:/Users/kwezz/.t3/projects/remiel/.cache/build/geo/`)

| File | Bytes | SHA-256 |
|---|---|---|
| `mangystau-contours.pmtiles` | 46,708,646 | `d00e632927b959dee65baf516e8d832334586c14f029ad6651dd72d95d40c30e` |
| `mangystau-hillshade.pmtiles` | 326,333,049 | `9b2ff831d96b2647dfa9f4c4a6f568213eaf9cc15cc921fc322c3ad4da70da3a` |
| `mangystau-satellite-2016.pmtiles` | 73,516,221 | `9cea1bce9e00ede331eb35db0fbdb93b1a08d8db5f33e19c423d7d8bdd08c78f` |
| total (3 new archives) | 446,557,916 | |

`mangystau.pmtiles` (10,752,684 bytes) is unchanged and stays in `data/manifests/geo.json`.

## Test results (30.11 ~10:35)

- `build_terrain.py --layer manifest` + `verify_terrain.py --manifest data/manifests/basemap.json`: 446,557,916 bytes, 3 archives, tile coverage and SHA-256 match.
- `pmtiles verify` on the three archives: completed without errors.
- Visual check: satellite z12/13/14 consistent at all 11 sites; hillshade relief visible at z10 and z14 (faint at z7, where the terrain is averaged).
- `validateStyleMin` (style spec 26.11.0) on `style-topo.json`: `[]`. Not rendered in a running MapLibre in this stream.
- `python -m unittest discover -s tools/data/geo`: 11 OK.
- `node --test --test-concurrency=1 "tests/**/*.test.ts"`: 61/61.
- `npm test -w @remiel/package-tool`: 14/14.
- `node tools/package/src/stage-assets.ts --out dist/assets --clean`: 12 assets, 1,179,481,910 bytes. A full release package was not built here.

## Unfinished actions

None in this stream.

## Next step

MOBILE-UX wires the style (see README, layer table, and `style` in `basemap.json`): register the four archives in the PMTiles protocol under the file names in `sources[].url`; reject an absent hillshade/contours/satellite tile with `status: 404` so MapLibre draws the parent; toggle `satellite-imagery`; keep attribution visible. Check labels and parent fallback on a device.

## Blockers

None.

## CONTRACT_REQUEST

None. The app wiring above belongs to MOBILE-UX.
