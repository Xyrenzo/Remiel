# S10 PREDICT

## Current task

2026-11-30 00:52 UTC+5. Resumed from `81b4015` on `agent/S10-PREDICT-3`. Completed the forced client-process restart and check-in-to-simulator alert tests. The baseline already contains lost registration and extension ACK coverage, SQLite reopen, sudden disconnect, recovery with PIN confirmation and real-graph coverage.

## Changed files

- `packages/predict/psp-client/client.test.ts`
- `packages/predict/test-support/crash-client.ts`
- `progress/S10-PREDICT.md`

## Decisions

- The first Node client process registers and acknowledges deadline revision 1, then holds the transport ACK for a ping the loopback PSP server has already committed. The test force-kills the process at that point and a second process opens the same on-disk SQLite journal with a reset monotonic clock. It restores the exact saved state, replays the same ping payload, and drains the outbox. The server acknowledges the replay as a duplicate and its SQL event log contains exactly one row per sequence.
- The grace test advances the injected server clock through the original and revised check-ins, the superseded alert time, and the final millisecond before the revised alert. At the revised boundary, the authenticated dispatcher feed reports one unconfirmed deadline alert and local simulator deliveries for the dispatcher and two fixture contacts. The test covers the client's 60-minute default and a 45-minute per-trip override.

## Test results

- `npm run typecheck` passed across all workspaces.
- `npm test -w @remiel/predict` passed 23/23, including APK-format Node and QuickJS parity and both loopback scenarios.
- `npm test -w @remiel/psp-server` passed 12/12.
- `node --test tests/isolation/features.test.ts` passed 2/2. The tested `safetrip assess` and `safetrip ask` outputs were byte-identical.

## Unfinished actions

- The on-device gate and field signal timeline remain unverified. The restart evidence covers the Node reference client.

## Next step

- Hand off the committed branch to the orchestrator for local integration. Carry the remaining Android integration requests into device verification.

## Blockers

- No blockers for this loopback checkpoint. S7's stationary Wi-Fi and LTE PoC snapshot does not provide a field signal timeline.

## CONTRACT_REQUEST

- S11 PSP: resolved in the baseline. The authenticated trip projection includes `alert_state` and `operator_close_reason`.
- MOBILE-INT: on merge, the temporary route rewrite in `apps/mobile/plugins/agent-entry.ts` can be removed. For pre-loss coverage, store `coverageForRoute(graph, routeEdgeIds)` in `AgentTripPlan.coverage_route` and feed observed route progress to GNSS input using `createRouteMatcher`. The native `TripAgentService` currently sends bare fixes.
- S7/MOBILE-INT: WorkManager's flush removes ACKed sparse pings out of band. `TripAgentService` should reconcile from exact durable ACKs (or serialize sync through the agent) instead of synthesizing a contiguous list from an empty outbox read. Android outbox enqueue currently uses `CONFLICT_REPLACE`; preserve the original record for a duplicate `(trip_id, seq)`.
