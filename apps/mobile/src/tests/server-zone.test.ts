// The server's search zone on the phone: read from GET /trips/:id during an alert, drawn with the phone's graph
// in search-priority colours, and kept apart from the confirmed fix.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { PspTripView } from "@remiel/contracts/psp";
import type { AgentState } from "@remiel/contracts/psp-agent";
import { initialAgentState } from "@remiel/predict/psp-agent";
import { createAgentCheckIn } from "../domain/agent-checkin.ts";
import { initialCheckIn } from "../domain/check-in.ts";
import { loadRegion, serverZoneLines } from "../domain/engine.ts";
import { mapOverlays } from "../domain/map.ts";
import { serverEvidence } from "../domain/psp-provider.ts";
import type { SimulatorTransport } from "../domain/psp-provider.ts";

const KM = 0.009;
const graph = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { id: "ab", from: "A", to: "B", length_km: 10, surface: "asphalt" },
      geometry: { type: "LineString", coordinates: [[51, 43], [51, 43 + 10 * KM]] } },
    { type: "Feature", properties: { id: "bc", from: "B", to: "C", length_km: 10, surface: "dirt" },
      geometry: { type: "LineString", coordinates: [[51, 43 + 10 * KM], [51, 43 + 20 * KM]] } },
  ],
};
const mitigations = readFileSync(new URL("../../../../data/mitigations.csv", import.meta.url), "utf8");
const region = loadRegion(JSON.stringify(graph), mitigations, "imported");

const view = (zone: boolean): Partial<PspTripView> => ({
  last_confirmed_fix: { lat: 43.045, lon: 51, accuracy_m: 15, source: "device_gps", status: "observed", seq: 3, device_time_ms: 0, received_at_ms: Date.parse("2026-12-01T10:00:00Z") },
  predicted_zone: zone ? {
    source: "test", method: "time_bounded_dijkstra", status: "inferred", confidence: null, generated_at_ms: Date.parse("2026-12-01T11:00:00Z"),
    elapsed_s: 3_600, assumptions: { vmax_by_surface_kmh: {}, v_offroad_kmh: 15, stops: "ignored_upper_bound" },
    intervals: [
      { edge_id: "ab", from_m: 5_000, to_m: 10_000, on_planned_route: true, priority: 1, reach_min: 0 },
      { edge_id: "bc", from_m: 0, to_m: 10_000, on_planned_route: false, priority: 2, reach_min: 5 },
      { edge_id: "unknown-edge", from_m: 0, to_m: 100, on_planned_route: false, priority: 3, reach_min: 9 },
    ],
    offgraph_radius_m: 0, total_km: 15.1, synthetic: false,
  } : null,
  zone_unavailable: zone ? null : "no_confirmed_fix",
});

test("server evidence: the fix as an observation and the zone as edge intervals, separately", () => {
  const evidence = serverEvidence(view(true));
  assert.deepEqual(evidence.point, { position: [51, 43.045], at: "2026-12-01T15:00:00+05:00", accuracyM: 15 });
  assert.equal(evidence.serverZone?.intervals.length, 3);
  assert.equal(evidence.serverZone?.generatedAt, "2026-12-01T16:00:00+05:00");
  assert.equal(serverEvidence(view(false)).serverZone, undefined);
  assert.deepEqual(serverEvidence(undefined), {});
});

test("the phone draws the server's intervals with its own graph, in search-priority order and colours", () => {
  const { ranked, missing } = serverZoneLines(region, serverEvidence(view(true)).serverZone!.intervals);
  assert.equal(missing, 1, "an edge the phone's graph does not have is skipped, not guessed");
  assert.deepEqual(ranked.map(item => item.priority), [1, 2]);
  // The first stretch starts half-way along A → B, where the zone starts.
  assert.ok(Math.abs(ranked[0]!.line[0]![1] - (43 + 5 * KM)) < 1e-6, JSON.stringify(ranked[0]!.line));
  const overlays = mapOverlays([], { ...initialCheckIn, phase: "alert", point: serverEvidence(view(true)).point,
    zone: { ranked, lines: ranked.map(item => item.line), computedAt: "x" } });
  const predicted = overlays.features.filter(feature => feature.properties.role === "predicted");
  assert.deepEqual(predicted.map(feature => feature.properties.priority), [1, 2]);
  assert.equal(overlays.features.filter(feature => feature.properties.role === "confirmed").length, 1);
});

test("native agent provider: during an alert the server's fix and zone are fetched, at most once a minute", async () => {
  let clock = 1_000_000;
  const state: AgentState = { ...initialAgentState(), trip: "ALERT_ACTIVE", trip_id: "11111111-1111-4111-8111-111111111111", token: "t".repeat(43) } as AgentState;
  const requests: string[] = [];
  const transport: SimulatorTransport = async request => {
    requests.push(`${request.method} ${request.url} ${request.headers["authorization"]?.slice(0, 7)}`);
    return { status: 200, body: view(true) };
  };
  const provider = createAgentCheckIn({
    agent: { getState: async () => ({ state }) as never, start: async () => {}, stop: async () => {}, command: async () => {} } as never,
    origin: "http://psp.test", transport, now: () => clock,
  });
  const first = await provider.getState();
  assert.equal(first.phase, "alert");
  assert.deepEqual(first.point?.position, [51, 43.045]);
  assert.equal(first.serverZone?.intervals.length, 3);
  assert.deepEqual(requests, [`GET http://psp.test/trips/${state.trip_id} Bearer `]);
  clock += 30_000;
  await provider.getState();
  assert.equal(requests.length, 1, "not refetched within a minute");
  clock += 31_000;
  await provider.getState();
  assert.equal(requests.length, 2);
});
