import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadRegion } from "./engine.ts";
import { applyObservations } from "./observed.ts";
import { combineSamples, dueForSample, latestOperator, parseNativeLog, sampleFrom } from "./signal-log.ts";

const graph = readFileSync(new URL("../tests/practice-graph.geojson", import.meta.url), "utf8");
const catalogue = readFileSync(new URL("../../../../data/mitigations.csv", import.meta.url), "utf8");
const region = loadRegion(graph, catalogue, "practice");
const now = Date.parse("2026-11-30T12:00:00Z");

/** Samples every ~200 m along edge e2 (51.9,43.6 → 52.3,43.55) with the given network type. */
function alongE2(networkType: string, operator = "Tele2") {
  return Array.from({ length: 200 }, (_, index) => {
    const fraction = (index + 0.5) / 200;
    return sampleFrom({ networkType, signalLevel: networkType === "none" ? null : 3, operator }, {
      at: now - 100_000 + index, lat: 43.6 - 0.05 * fraction, lon: 51.9 + 0.4 * fraction, accuracyM: 8,
    })!;
  });
}

test("measured silence replaces the modelled flag only in the app's copy of the graph", () => {
  const { region: observed, summary } = applyObservations(region, alongE2("none"), now, {});
  assert.ok(observed);
  assert.equal(observed.graph.edgeById.get("e2")!.no_coverage, true);
  assert.equal(region.graph.edgeById.get("e2")!.no_coverage, false, "the published graph is untouched");
  assert.equal(summary.noSignal, 1);
  assert.equal(summary.covered, 0);
  assert.equal(summary.operator, "Tele2");
  assert.notEqual(summary.key, "");
  assert.equal(summary.features.features[0]!.properties.state, "no_signal");
});

test("measured service marks the road covered; no samples change nothing", () => {
  assert.equal(applyObservations(region, alongE2("4G"), now, {}).summary.covered, 1);
  const none = applyObservations(region, [], now, {});
  assert.equal(none.region, null);
  assert.equal(none.summary.key, "");
});

test("log helpers: pacing, broken native lines, newest operator, rejected readings", () => {
  assert.equal(dueForSample(null, 0, "4G"), true);
  assert.equal(dueForSample({ at: 0, networkType: "4G" }, 5_000, "4G"), false);
  assert.equal(dueForSample({ at: 0, networkType: "4G" }, 5_000, "none"), true);
  assert.equal(dueForSample({ at: 0, networkType: "4G" }, 15_000, "4G"), true);
  const web = alongE2("4G").slice(0, 2);
  const lines = `${JSON.stringify(alongE2("none", "Beeline")[5])}\n{"at":1,"lat":\n`;
  assert.equal(parseNativeLog(lines).length, 1);
  const combined = combineSamples(web, lines);
  assert.equal(combined.length, 3);
  assert.equal(latestOperator(combined), "Beeline");
  assert.equal(sampleFrom({ networkType: "wifi", signalLevel: 3, operator: null }, { at: 1, lat: 43, lon: 51, accuracyM: 5 }), null);
});
