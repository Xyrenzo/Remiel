# WEATHER

## Current task

Implement app-side online forecast, stale-cache handling and regional monthly climatology for binding 30 November feedback item 8. Branch `agent/WEATHER`, based on `d4b7559`.

## Changed files

- `packages/contracts/src/weather.ts`, `packages/contracts/src/index.ts`, `packages/contracts/README.md`
- `packages/weather/` for the package, browser integration README, climatology builder and tests
- `packages/weather/data/mangystau-era5-1991-2020.json` and `data/manifests/weather.json` for the derived data and provenance
- `package-lock.json` for the workspace link

## Decisions

- Open-Meteo Forecast API with explicit ECMWF IFS 0.25° model, Celsius, m/s, mm and Unix timestamps pinned to UTC. Fetch injection is mandatory and the eight-second default timeout covers both headers and JSON. Verified on 30 November that the free endpoint requires non-commercial use and that the data licence requires attribution and indicating modifications.
- Sample the route by distance, including start and destination. The cap is 24 locations per plan and passage times assume uniform speed. A plan describes one day or section. Route-wide maxima fill the raw ТЗ fields. Separate calls with timed section geometry can provide finer-grained inputs.
- Use complete hourly precipitation buckets, ending at or before each passage time. Missing buckets stay unknown. Cache age is measured from download, with a six-hour cutoff and stale handling for device clock rollback.
- ERA5 climatology uses local dates at fixed UTC+05:00, a 3 × 4 grid covering the regional extent and the 1991–2020 standard period. The inputs are cached in the shared `.cache/build/WEATHER/era5/` directory. The 20,124-byte dataset SHA-256 is `8f89e30e26ff87c8337e3b8ab7cdfd147f7103a820698100e83755612531bd11`. The manifest links to the Copernicus dataset and records the source request and input SHA-256 values.

## Test results

- `node --test --test-concurrency=1 "tests/**/*.test.ts"` — 61 passed, 0 failed, including CLI byte-isolation checks.
- `npm run typecheck` — passed after the dataset was generated.
- `npm test -w @remiel/weather` — 12 passed, 0 failed, including fast-check properties and the dataset SHA check.
- Live Node 24 package probe — ECMWF IFS returned 240 hours each for six route points, including the destination. Restored cache supplied all three fields and no-cache resolution supplied all three climatology fields.
- esbuild browser ESM smoke build — passed.

## Unfinished actions

- MOBILE-UX owns the application screen, local storage wiring and user-facing source labels. The README gives the exact package calls and the dependency to add when wiring imports.

## Next step

Orchestrator can integrate the local branch. MOBILE-UX can wire the forecast refresh action, cache age warning, editable suggestions and attribution following the package README.

## Blockers

None. An initial parallel archive request hit HTTP 429. The sequential builder completed all 12 points by caching each successful response and observing the provider's published reset.
