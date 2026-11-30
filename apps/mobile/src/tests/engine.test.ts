import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { askOffline, initialContext } from "../domain/assistant.ts";
import { assessInput, changeInput, departureShifts, evaluateTrip, loadRegion } from "../domain/engine.ts";
import { prepareSos } from "../domain/sos.ts";
import { networkReplay, signalSummary } from "../domain/telemetry.ts";
import { demoTrip } from "./t001.ts";
import { catalogs } from "./catalogs.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const region = loadRegion(read("./practice-graph.geojson"), read("../../../../data/mitigations.csv"), "practice");

test("T-001: red because of the fuel gap, with a reason, a mitigation and a verified what-if", () => {
  const result = assessInput(demoTrip, region);
  assert.equal(result.level, "red");
  assert.deepEqual(result.hazards.map(h => [h.code, h.segment, h.day]), [["fuel_gap", "A-C", 1]]);
  assert.equal(result.distanceKm, 90);
  assert.equal(result.driveMin, 120);
  assert.ok(result.mitigations.some(m => m.code === "fuel_at_start" && m.text.kk && m.text.ru && m.text.en));
  assert.match(result.summaries.ru, /90 км без заправки|До конца маршрута 90 км/);
  for (const summary of Object.values(result.summaries)) assert.match(summary, /80%/);
  assert.equal(result.segments[0]!.fuelGap, true);
  const fuel = result.candidates.find(c => c.change.fuelFraction !== undefined)!;
  assert.ok(fuel, "a fuel what-if is offered");
  assert.equal(assessInput(fuel.input, region).level, fuel.level);
  assert.notEqual(fuel.level, "red");
});

test("insufficient_data keeps proven hazards and names missing fields (ADR-005)", () => {
  const input = structuredClone(demoTrip);
  delete input.water_l;
  const result = assessInput(input, region);
  assert.equal(result.level, "insufficient_data");
  assert.ok(result.missingFields.includes("water_l"), result.missingFields.join());
  assert.ok(result.hazards.some(h => h.code === "fuel_gap"));
  assert.deepEqual(result.candidates, []);
});

test("a departure that moves to the previous day is reported with its new date", () => {
  const input = structuredClone(demoTrip);
  input.days[0]!.start_at = "2026-11-29T00:30:00+05:00";
  const next = changeInput(input, { departEarlierMinutes: 60 });
  assert.deepEqual(departureShifts(input, next), [{
    day: 1, from: "2026-11-29T00:30:00+05:00", to: "2026-11-28T23:30:00+05:00", otherDate: true,
  }]);
});

test("the after-sunset what-if shows the new departure time", () => {
  const input = structuredClone(demoTrip);
  input.days[0]!.start_at = "2026-11-28T16:00:00+05:00";
  input.vehicle = { drive: "4WD", full_range_km: 400, fuel_fraction: 1 };
  const result = assessInput(input, region);
  assert.deepEqual(result.hazards.map(h => h.code), ["after_sunset"]);
  const early = result.candidates.find(c => c.change.departEarlierMinutes !== undefined)!;
  assert.equal(early.departures[0]!.to, "2026-11-28T15:00:00+05:00");
  assert.equal(early.level, "green");
});

test("assistant: sunset answer cites an openable calculation; unknown facts are refused", async () => {
  const context = initialContext(demoTrip);
  const sunset = await askOffline({ qid: "Q-001", lang: "ru", question: "Успею ли до заката?", context }, demoTrip, region);
  assert.equal(sunset.abstained, false);
  assert.equal(sunset.language, "ru");
  assert.equal(sunset.citations.length, 1);
  assert.match(sunset.citations[0]!.uri, /^calc:T-001#/);
  assert.equal((sunset.citations[0]!.value as { arrival_at: string }).arrival_at, "2026-11-28T16:00:00+05:00");
  const rules = await askOffline({
    qid: "Q-002", lang: "en", question: "What are the rules at the Beket-Ata mosque?", context,
  }, demoTrip, region);
  assert.equal(rules.abstained, true);
  assert.deepEqual(rules.citations, []);
});

test("modelled coverage is labelled as an estimate on segments", () => {
  const graph = JSON.parse(read("./practice-graph.geojson"));
  graph.provenance_profiles = [{
    no_coverage: { status: "inferred", confidence: "low", source: "test fixture", method: "model" },
  }];
  graph.features[0].properties.provenance_ref = 0;
  graph.features[0].properties.no_coverage = true;
  const modelled = loadRegion(JSON.stringify(graph), read("../../../../data/mitigations.csv"), "imported");
  const [segment] = assessInput(demoTrip, modelled).segments;
  assert.equal(segment!.coverageEstimate, true);
  assert.equal(segment!.coverageGap, true);
  assert.equal(assessInput(demoTrip, region).segments[0]!.coverageEstimate, false);
});

test("imported graphs apply configured turns to selected alternatives", () => {
  const graph = JSON.stringify({ edges: [
    { id: "a", from: "A", to: "B", osm_way_id: 1 },
    { id: "direct", from: "B", to: "C", osm_way_id: 2 },
    { id: "detour", from: "B", to: "D", osm_way_id: 3 },
    { id: "return", from: "D", to: "C", osm_way_id: 4 },
  ].map(edge => ({ ...edge, length_km: 1, surface: "asphalt" })) });
  const imported = loadRegion(graph, read("../../../../data/mitigations.csv"), "imported", {
    navigation: {
      applyTurnRestrictions: true,
      turnRestrictions: { restrictions: [{
        tags: { restriction: "no_left_turn" },
        members: [{ role: "from", type: "w", ref: 1 }, { role: "via", type: "n", ref: "B" }, { role: "to", type: "w", ref: 2 }],
      }] },
    },
  });
  const defaultRoute = evaluateTrip(demoTrip, imported).evaluation.edges;
  const alternative = evaluateTrip(demoTrip, imported, "safest").evaluation.edges;
  assert.ok(defaultRoute.known && alternative.known);
  assert.deepEqual(defaultRoute.value.map(edge => edge.edge_id), ["a", "direct"]);
  assert.deepEqual(alternative.value.map(edge => edge.edge_id), ["a", "detour", "return"]);
});

test("SOS stays within 160 ASCII characters and needs only coordinates", () => {
  const prepared = prepareSos({
    latitude: "43.65", longitude: "51.2", people: "", vehicle: "Тойота Ленд Крузер ".repeat(6), water: "12",
    incident: "Сломалась машина, нужна помощь ".repeat(10), returnTime: "",
  })!;
  assert.ok(prepared.body.length <= 160);
  assert.match(prepared.body, /^[\x20-\x7e]+$/);
  assert.ok(prepared.missing.includes("people"));
  assert.equal(prepareSos({ latitude: "", longitude: "51", people: "2", vehicle: "x", water: "1", incident: "x", returnTime: "" }), undefined);
});

test("network replay degrades and then goes offline using the predict policy", () => {
  assert.equal(signalSummary(networkReplay.slice(0, 1)).plan?.connectivity, "ONLINE");
  const falling = signalSummary(networkReplay.slice(0, 5));
  assert.equal(falling.trend, "falling");
  assert.equal(falling.plan?.connectivity, "DEGRADED");
  assert.equal(signalSummary(networkReplay).plan?.connectivity, "OFFLINE");
  assert.equal(signalSummary([]).plan, null);
});

test("kk, ru and en catalogs have the same keys and placeholders, and are marked machine translated", () => {
  const { en, ru, kk } = catalogs;
  for (const [name, catalog] of Object.entries({ ru, kk })) {
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), name);
    for (const [key, text] of Object.entries(en)) {
      const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
      assert.deepEqual(placeholders(catalog[key]!), placeholders(text), `${name}.${key}`);
      assert.ok(catalog[key]!.trim(), `${name}.${key} is empty`);
    }
  }
  for (const catalog of Object.values(catalogs)) assert.equal(catalog._status, "machine_translated");
});

test("Android notification strings exist in ru (default), en and kk with the same keys", () => {
  const strings = (folder: string) => {
    const xml = readFileSync(new URL(`../../android/app/src/main/res/${folder}/strings.xml`, import.meta.url), "utf8");
    return new Map([...xml.matchAll(/<string name="(\w+)"( translatable="false")?>([^<]*)<\/string>/g)]
      .filter(match => !match[2]).map(match => [match[1]!, match[3]!]));
  };
  const ru = strings("values");
  assert.ok(ru.size >= 13, String(ru.size));
  for (const folder of ["values-en", "values-kk"]) {
    const other = strings(folder);
    assert.deepEqual([...other.keys()].sort(), [...ru.keys()].sort(), folder);
    for (const [key, text] of other) assert.ok(text.trim() && text !== ru.get(key), `${folder}.${key}`);
  }
});
