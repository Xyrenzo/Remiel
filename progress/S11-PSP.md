## Current task

PSP backend (stream S11). Started 2026-11-29 13:44 UTC+5 (Codex); resumed ~19:00 by Claude on branch `t3/psp-reachability-sync` from `7a1bdd4`. All remaining items of the resume brief are implemented.

## Changed files

- `packages/contracts/src/psp.ts` — HTTP DTOs. Added: `PspTripView` (GET /trips/:id), `alert_state` / `operator_close_reason` on `PspTripStatus`, `intervals_total` / `intervals_truncated`, `PSP_MAX_ZONE_INTERVALS`.
- `apps/psp-server/src` — server; `graph-reachability.ts` (GRAPH adapter), `zone.ts`, `reliability.test.ts` (new), `integration.test.ts`.
- `apps/psp-server/public/dispatcher.js` — truncation notice.
- `apps/psp-server/{Dockerfile,Dockerfile.dockerignore,README.md}` — container and Russian deploy guide.
- `apps/psp-server/package.json` — devDependency `@remiel/predict` (wire interop test only).
- `progress/S11-PSP.md`

## Decisions

- S11 owns the HTTP DTOs and server; S10 owns the client FSM. Server receipt/registration clock sets deadlines; changes are persisted before ACK.
- Notifications go only to the local SQLite simulator (transactional outbox). No public deployment or paid services.
- Client integration: GET `/policy` before consent, POST `/trips`, GET `/trips/:id`, POST `/trips/:id/{pings,extend,arrived,safe,cancel,manual-sos,need-help}`. Underscore forms `manual_sos` / `need_help` are accepted too, because `packages/predict/psp-client/wire.ts` posts them (they returned 404 before).
- `alert_state` and `operator_close_reason` are sent in every status because PREDICT's decoder needs them to accept an operator closure.
- Keep the registration nonce/payload until ACK. Ping ACKs list every accepted/duplicate seq. Seq starts at 1. Extend sends the offset from `registered_at_ms`, the last ACKed `deadline_revision` and a stable `request_id`.
- Registration replays reproduce the token from the server secret and the client nonce; only token hash, keyed PIN verifier and secret-free ACK are stored.
- Zone = GRAPH `reachable()` only. `PSP_GRAPH_PATH` takes the CORE GeoJSON format (`parseGraph` + `fromRoadGraph`): `data/trips_graphs/synthetic.geojson` or DATA-GEO `roads.geojson`. `PSP_SYNTHETIC_ZONE` was removed. `syntheticReachability` stays exported (UI tests import it) and now runs a one-edge fixture graph through the same adapter.
- A graph marked `synthetic: true` never yields a zone for a non-synthetic plan. A file without the marker is treated as not synthetic.
- Fix age: anchor = `device_time_ms + min(server receipt − device time)`, clamped to [registered_at, received_at]. Before this, a fix replayed from the offline outbox was aged from receipt and the zone was far too small.
- Open-alert zones are recomputed every 5 min by the watchdog (no notification). The observed fix is never modified by it.
- Zone intervals are capped at 2000 (planned route first, then soonest reached); totals cover the whole zone. The regional graph yields up to ~121k intervals (6.4 MB uncapped).
- Traveller view: GET `/trips/:id` returns `last_confirmed_fix`, `predicted_zone`, `zone_unavailable` as separate fields; the zone exists only while there is an alert.

## Test results

- `npm run typecheck -w @remiel/{contracts,predict,mobile,psp-server}` → clean.
- `npm test -w @remiel/psp-server` → 12/12. `-w @remiel/mobile` → 12/12 (real round trips with this server). `-w @remiel/core` → 90/90. `-w @remiel/predict` → 0 test files in this checkout.
- Brief coverage: connection loss, watchdog continuing, check-in expiry, unconfirmed alert, reconnection, duplicate/out-of-order redelivery, coordinate update, PIN confirmation, client outbox restart, server force-kill restart (`integration.test.ts`); reachability zone, truncation, synthetic graph, clock skew both ways, zone refresh, alert never auto-closed over 10 days + restart, force-kill with open alert, PREDICT wire encoder/decoder (`reliability.test.ts`).
- Smoke run of `main.ts` with DATA-GEO `roads.geojson` (SHA-256 `d3c934d8cf06a6750b8a734c23c31c21b16e0a786ce777043f6faa8dd7318509`, 121 591 edges): fix snapped, zone built, `synthetic: false`. Parse ~2.5 s; RSS ~617 MB; zone at 0.25/1/4/12 h took 269/108/669/625 ms, ≤160 KiB JSON. Whole-process startup on this loaded machine varied 10–86 s (also for the 331-edge graph).
- Docker image NOT built (REL owns Docker builds). The exact file layout of the Dockerfile was recreated in a scratch folder: server booted, `/health` and `/dispatcher` → 200.
- Not tested: a physical phone over a hotspot, a VPS.

## Unfinished actions

- None in the brief. Device/hotspot check belongs to I2 with ANDROID/UI.

## Next step

- I2: on a phone, run registration → airplane mode → extend (stays pending) → reconnect (ACK) → manual SOS → dispatcher close, following `apps/psp-server/README.md`.

## Blockers

- None.

## CONTRACT_REQUEST

- Orchestrator: `package-lock.json` is out of sync (`npm ci` fails: "Missing: @remiel/cli@0.1.0 from lock file"). Regenerate it; this branch also adds `@remiel/predict` as a psp-server devDependency. Installed here with `npm install --no-package-lock`.
- REL: build-check `docker build -f apps/psp-server/Dockerfile -t remiel-psp .`.
- S8 UI: `PspTripView` now carries `last_confirmed_fix` / `predicted_zone` for the owner. Draw them as different things; the zone is inferred. `intervals[].edge_id` needs road geometry on the client.
- S7 ANDROID: a release APK needs cleartext permission for the private-network `http://` simulator.
- S10 PREDICT: no change required.
