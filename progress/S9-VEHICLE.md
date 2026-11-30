## Current task

S9 implementation complete. The package and its contract are ready for MOBILE-INT.

## Changed files

- `packages/vehicle/`: read-only ELM327 session, PID discovery and decoding, Android transport adapter, providers, simulator, range assessment, warnings, and tests.
- `packages/contracts/src/vehicle.ts`: transport, telemetry, and advisory range contracts.
- `packages/vehicle/README.md`: MOBILE-INT instructions for the vehicle screen, Android allow-list, and planner card.
- `progress/S9-VEHICLE.md`

## Decisions

- The live policy allows selected mode 01 and 09 requests plus adapter initialization. Modes 02/03/07 are excluded from live transmission. Existing DTC transcripts still decode in replay.
- The Android bridge closes its connection on read timeout. The package records the timeout and blocks further writes until the mobile UI opens a new connection.
- Dynamic consumption uses a rolling median of at least five valid fuel-rate and speed pairs. The displayed range uses a ±15% consumption scenario and a separate 20% reserve at the lower bound. Manual consumption or full range supplies a fallback.
- Advice carries source, method, status, and qualitative confidence. It is calculated outside the competition assessment, with no core dependency on vehicle.

## Test results

- `npm run typecheck -w @remiel/vehicle -w @remiel/contracts` — both passed.
- `npm test -w @remiel/vehicle` — 68/68 passed. The session spy recorded zero forbidden writes. Four simulator protocol variants passed JSONL round-trip. The Android plugin interface was exercised with a simulator, including native timeout behavior.
- `npm test -w @remiel/cli` — 6/6 passed.
- `node --test tests/isolation/features.test.ts` — 2/2 passed on rerun. The first run reported ENOSPC for an assessment output write. On rerun, assess and ask stayed byte-identical across the tested feature flags.
- Public package import resolved after `npm install --workspace @remiel/vehicle --no-package-lock --ignore-scripts --no-audit --no-fund`. Exported native policy contains 288 allowed commands.
- `git diff 39c36a8 --name-only -- research packages/core apps/cli` — empty.

## Unfinished actions

- APK wiring and device-level confirmation are pending.
- Parked-car acceptance remains unverified.

## Next step

MOBILE-INT can pick up the branch and follow the package README for the vehicle screen, planner advice, and the APK native allow-list.

## Blockers

- The simulator verifies the TypeScript integration against the plugin contract. Actual SPP/BLE behavior needs device evidence.

## CONTRACT_REQUEST

- MOBILE-INT / ANDROID: declare the workspace dependency and use `ELM327_ALLOWED_COMMANDS` to generate the native asset. The R5-derived asset omits `0111` and some PID support block queries.
- Orchestrator: regenerate the root lockfile at integration per the agent protocol.
