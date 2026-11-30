// The traveller-facing view of an assessment on the real Mangystau data: the plan builds a valid trip
// record, place search and GPS snapping work, and the briefing sorts factors honestly (no_coverage_long
// is preparation, not a hazard) without changing the competition record.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { briefing, PREPARATION_CODES } from "../domain/briefing.ts";
import { readBundledGraph } from "../domain/bundled-graph.ts";
import { createEngineHost } from "../domain/engine-host.ts";
import { assessInput, loadRegion } from "../domain/engine.ts";
import type { Region, RegionData } from "../domain/engine.ts";
import { nearestNode, placeChoices, searchPlaces } from "../domain/places.ts";
import { buildTrip, defaultDeparture, newPlan, planFromInput, planMissing, tripId } from "../domain/plan.ts";
import type { Plan } from "../domain/plan.ts";
import { emptyPlanDefaults } from "../domain/settings.ts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");
const data: RegionData = {
  placesJsonl: read("data", "kb", "places.jsonl"), competition: JSON.parse(read("config", "competition.json")),
};
let region: Region;
let graphText: string;

before(async () => {
  const bytes = readFileSync(join(root, "data", "geo", "roads.geojson.gz"));
  graphText = await readBundledGraph("https://localhost/x", (async () => new Response(new Uint8Array(bytes))) as typeof fetch);
  region = loadRegion(graphText, read("data", "mitigations.csv"), "bundled", data);
});

function aktauToBeketAta(): Plan {
  const places = placeChoices(region, "en");
  const aktau = places.find(place => place.id === "np-aktau")!;
  const beket = places.find(place => place.id === "beket-ata")!;
  return {
    ...newPlan(emptyPlanDefaults, Date.parse("2026-11-30T10:00:00+05:00")),
    from: { kind: "place", id: aktau.id, node: aktau.node }, to: { kind: "place", id: beket.id, node: beket.node },
    departure: "2026-12-01T08:00", drive: "4WD", fullRange: "500", fuelPercent: "100", vehicles: "1", people: "2",
    water: "20", temperature: "10", gust: "6", rain: "0",
  };
}

test("plan: departure defaults to the next quarter hour in UTC+5; empty fields stay null", () => {
  assert.equal(defaultDeparture(Date.parse("2026-11-30T10:07:00+05:00")), "2026-11-30T10:15");
  assert.equal(tripId("2026-12-01T08:00"), "TRIP-20261201-0800");
  const plan = newPlan(emptyPlanDefaults, Date.parse("2026-11-30T10:00:00+05:00"));
  assert.equal(buildTrip(plan), null, "no trip without start and destination");
  const trip = buildTrip({ ...plan, from: { kind: "node", node: "1" }, to: { kind: "node", node: "2" } })!;
  assert.deepEqual(trip.weather, { temp_c: null, gust_m_s: null, rain_72h_mm: null });
  assert.equal(trip.water_l, null);
  assert.ok(planMissing(plan).includes("water"));
});

test("places: search finds KB places in any language and alias", () => {
  const places = placeChoices(region, "ru");
  assert.ok(places.length > 250);
  assert.equal(searchPlaces(places, "beket")[0]?.id, "beket-ata");
  assert.equal(searchPlaces(places, "бекет")[0]?.id, "beket-ata");
  assert.ok(searchPlaces(places, "бозжыра").some(place => place.id === "bozzhyra"));
  assert.ok(searchPlaces(places, "")[0]?.keyPlace, "key places first without a query");
});

test("GPS: a position in Aktau snaps to a nearby road node; far away it does not", () => {
  const snapped = nearestNode(region, [51.1682, 43.6353]);
  assert.ok(snapped && snapped.km < 2, JSON.stringify(snapped));
  assert.equal(nearestNode(region, [76.95, 43.24]), null, "Almaty is outside the region");
});

test("briefing: Aktau → Beket-Ata is yellow only because of a preparation item", () => {
  const plan = aktauToBeketAta();
  const input = buildTrip(plan)!;
  const result = assessInput(input, region);
  assert.equal(result.level, "yellow");
  const brief = briefing(result, input);
  assert.equal(brief.reason, "preparationOnly");
  assert.deepEqual(brief.hazards, []);
  assert.deepEqual(brief.preparation.map(item => item.code), ["no_coverage_long"]);
  assert.ok(PREPARATION_CODES.has("no_coverage_long"));
  const satisfied = brief.satisfied.map(item => item.code);
  for (const code of ["water", "four_wd", "daylight", "weather_calm"] as const) assert.ok(satisfied.includes(code), code);
  assert.ok(!satisfied.includes("convoy"), "one vehicle is not reported as a convoy");
  const stretch = result.facts!.coverageStretches[0]!;
  assert.ok(stretch.km! > 100 && stretch.status === "inferred", JSON.stringify(stretch));
  assert.equal(stretch.toPlace?.placeId, "beket-ata");
  assert.ok(brief.unknowns.some(item => item.key === "requires_4wd" && item.status === "unknown"),
    "unknown 4WD need is reported, never claimed suitable");
});

test("briefing: a real hazard stays a hazard; 2WD is not reported as satisfied", () => {
  const plan = { ...aktauToBeketAta(), departure: "2026-12-01T15:00", drive: "2WD" };
  const input = buildTrip(plan)!;
  const result = assessInput(input, region);
  const brief = briefing(result, input);
  assert.ok(brief.hazards.some(item => item.code === "after_sunset"));
  assert.equal(brief.reason, "hazards");
  assert.ok(!brief.satisfied.some(item => item.code === "four_wd" || item.code === "daylight"));
});

test("plan from a what-if input keeps named endpoints", () => {
  const plan = aktauToBeketAta();
  const input = buildTrip(plan)!;
  const next = planFromInput({ ...input, water_l: 30 }, plan);
  assert.equal(next.water, "30");
  assert.equal(next.from?.kind, "place");
});

test("engine host (worker side) answers like the direct engine", async () => {
  const host = createEngineHost(async () => [], (async () => new Response(graphText)) as typeof fetch);
  const info = await host.handle({ method: "loadBundled", url: "https://localhost/x", setup: { catalogueCsv: read("data", "mitigations.csv"), data } });
  assert.equal(info && "edges" in info && info.edges, region.graph.edges.length);
  const input = buildTrip(aktauToBeketAta())!;
  const viaHost = await host.handle({ method: "assess", input, routeId: null });
  assert.equal((viaHost as { recordJsonl: string }).recordJsonl, assessInput(input, region).recordJsonl);
});
