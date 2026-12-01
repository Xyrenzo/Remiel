// Bridge between the app and `safetrip assess`: the record comes from the headless pipeline of apps/cli
// (the same code the CLI runs, so the bytes match); @remiel/core supplies geometry and what-if.
// Pure: the graph, the mitigation catalogue and the KB text are passed in.
import { assessTrips, parseJsonl, toJsonl } from "@remiel/cli";
// Not exported by the headless index yet (CONTRACT_REQUEST to CORE); pure module, no node: imports.
import { sacredRulesFrom } from "../../../cli/src/kbrules.ts";
import type { AskKbPlace } from "@remiel/ai";
import type { AssessRecord, CalcRecord, CompetitionConfig } from "@remiel/contracts";
import { counterfactual, model, parse, routing, time } from "@remiel/core";
import { summarize } from "@remiel/core/i18n";
import { buildMitigations, parseMitigationsCsv } from "@remiel/core/mitigations";
import type { MitigationDefinition } from "@remiel/core/mitigations";
import { routeFacts } from "./route-facts.ts";
import { asNumber, asRecord, atUtcPlus5, readStops } from "./trip.ts";
import type {
  Assessment, LonLat, MitigationText, RouteSegment, TripChange, TripInput, WhatIf,
} from "./trip.ts";

export interface Region {
  /** `bundled` is the committed Mangystau OSM graph packaged with the app. */
  kind: "practice" | "imported" | "bundled";
  graph: parse.RoadGraph;
  catalogue: readonly MitigationDefinition[];
  /** Records of the bundled knowledge base (data/kb/places.jsonl); empty when none is packaged. */
  places: readonly AskKbPlace[];
  competition: CompetitionConfig;
  navigation?: ReturnType<typeof routing.createNavigationRouter>;
  /** Date the road data was prepared, when the file states one. Never guessed. */
  dataDate: string | null;
}

export interface RegionData {
  /** Text of data/kb/places.jsonl. */
  placesJsonl?: string;
  /** config/competition.json; ADR-005 `literal` by default. */
  competition?: CompetitionConfig;
  /** Date from the data manifest, used only when the graph file states none. */
  dataDate?: string;
  navigation?: routing.NavigationConfig;
}

export function parsePlaces(placesJsonl: string): AskKbPlace[] {
  return parseJsonl(placesJsonl).filter(line => line.ok).map(line => line.value as AskKbPlace);
}

export function loadRegion(
  graphSource: string, catalogueCsv: string, kind: Region["kind"], data: RegionData = {},
): Region {
  const document: unknown = JSON.parse(graphSource.replace(/^﻿/, ""));
  const graph = parse.parseGraph(document);
  if (!graph.edges.length) throw new Error("The road graph has no edges");
  const meta = asRecord(asRecord(document)?.metadata) ?? asRecord(document);
  const date = [meta?.data_date, meta?.generated_at, meta?.retrieved_at]
    .find((value): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d/.test(value));
  return {
    kind, graph, catalogue: parseMitigationsCsv(catalogueCsv), dataDate: date?.slice(0, 10) ?? data.dataDate ?? null,
    places: parsePlaces(data.placesJsonl ?? ""), competition: data.competition ?? { missingPolicy: "literal" },
    ...(kind !== "practice" && data.navigation && { navigation: routing.createNavigationRouter(graph, data.navigation) }),
  };
}

export interface Evaluated {
  parsed: parse.ParsedTrip;
  evaluation: model.TripEvaluation;
  router: model.RouterPort;
  routeId: string | null;
}

/** `routeId` selects a what-if route offered for the same input; the shortest path is the default. */
export function evaluateTrip(input: TripInput, region: Region, routeId: string | null = null): Evaluated {
  const parsed = parse.parseTrip(input, input.trip_id);
  const base = model.buildEvaluation(parsed, region.graph, { router: model.graphRouter });
  const alternative = routeId === null ? undefined
    : counterfactual.routeAlternatives(region.graph, base, 3, region.navigation).find(route => route.id === routeId)?.router;
  if (!alternative) return { parsed, evaluation: base, router: model.graphRouter, routeId: null };
  return {
    parsed, router: alternative, routeId,
    evaluation: model.buildEvaluation(parsed, region.graph, { router: alternative }),
  };
}

/** One trip through the `safetrip assess` pipeline. `router` is set only for a what-if route. */
function headless(input: TripInput, region: Region, router?: model.RouterPort) {
  const result = assessTrips(parseJsonl(JSON.stringify(input)), region.graph, {
    competition: region.competition, catalogue: region.catalogue,
    hasSacredRules: sacredRulesFrom(region.places), ...(router && { router }),
  });
  return {
    record: result.records[0] as unknown as AssessRecord,
    recordJsonl: toJsonl(result.records),
    calc: result.calc as unknown as CalcRecord[],
  };
}

const alternativeRouter = (evaluated: Evaluated) => evaluated.routeId === null ? undefined : evaluated.router;

type Visit = model.TripEvaluation["days"][number]["legs"][number]["edges"];

/** True when any coverage flag on the leg is a model estimate and not an observation. */
function inferredCoverage(edges: Visit): boolean {
  return edges.known && edges.value.some(visit => parse.provenanceStatus(visit.provenance, "no_coverage") === "inferred");
}

function coverageState(edges: Visit): boolean | undefined {
  if (!edges.known) return undefined;
  let complete = true;
  for (const visit of edges.value) {
    const flag = visit.flags.no_coverage;
    if (!flag.known || visit.edge.defaulted_flags.includes("no_coverage") ||
        parse.provenanceStatus(visit.provenance, "no_coverage") === "unknown") complete = false;
    else if (flag.value) return true;
  }
  return complete ? false : undefined;
}

function geometryOf(edges: Visit): LonLat[] | undefined {
  if (!edges.known || !edges.value.every(visit => visit.edge.geometry?.length)) return undefined;
  return edges.value.flatMap(visit => visit.edge.geometry!.map(([lon, lat]): LonLat => [lon, lat]));
}

function segmentsOf(evaluation: model.TripEvaluation, assessed: AssessRecord): RouteSegment[] {
  const fuelGaps = assessed.factors.filter(factor => factor.code === "fuel_gap");
  const fuelEdges = new Set<string>();
  if (evaluation.fuel.intervals.known) {
    for (const interval of evaluation.fuel.intervals.value) {
      if (fuelGaps.some(factor => factor.segment === interval.id)) {
        for (const id of interval.edge_ids) fuelEdges.add(id);
      }
    }
  }
  return evaluation.days.flatMap(day => day.legs.map((leg): RouteSegment => {
    const out = assessed.segments.find(segment => segment.id === leg.id && segment.day === leg.day);
    const ids = leg.edges.known ? leg.edges.value.map(visit => visit.edge_id) : [];
    const factors = assessed.factors.filter(factor => factor.day === leg.day
      && (factor.segment === leg.id || ids.includes(factor.segment)));
    return {
      id: leg.id, day: leg.day, edgeIds: ids,
      distanceKm: out?.distance_km ?? null, driveMin: out?.drive_min ?? null, arriveAt: out?.arrive_at ?? null,
      geometry: geometryOf(leg.edges),
      fuelGap: ids.some(id => fuelEdges.has(id)),
      coverageGap: coverageState(leg.edges),
      coverageEstimate: inferredCoverage(leg.edges),
      risk: factors.length > 0 || ids.some(id => fuelEdges.has(id)),
    };
  }));
}

function mitigationsOf(assessed: AssessRecord, region: Region): MitigationText[] {
  return assessed.mitigations.flatMap(measure => {
    const definition = region.catalogue.find(entry => entry.code === measure.code);
    return definition ? [{
      code: measure.code, factor: definition.factor, segment: measure.segment,
      text: definition.text, status: definition.status,
    }] : [];
  });
}

/**
 * Applies a verified change to the app's trip record. Departure times are rewritten only where the record
 * uses the canonical key; the caller re-assesses the result, so an unapplied change is never shown.
 */
export function changeInput(input: TripInput, change: TripChange): TripInput {
  const next = structuredClone(input);
  if (change.departEarlierMinutes) {
    for (const day of next.days) {
      const start = time.parseIso(day.start_at);
      if (start) day.start_at = time.formatIso(start.epoch_ms - change.departEarlierMinutes * 60_000, start.sub_ns);
    }
  }
  if (change.waterLiters !== undefined) next.water_l = change.waterLiters;
  if (change.fuelFraction !== undefined) next.vehicle = { ...asRecord(next.vehicle), fuel_fraction: change.fuelFraction };
  if (change.vehicles !== undefined) next.vehicles = change.vehicles;
  return next;
}

export function departureShifts(before: TripInput, after: TripInput) {
  return before.days.flatMap((day, index) => {
    const from = String(day.start_at ?? "");
    const to = String(after.days[index]?.start_at ?? "");
    if (from === to || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))) return [];
    const [local, shifted] = [atUtcPlus5(Date.parse(from)), atUtcPlus5(Date.parse(to))];
    return [{
      day: asNumber(day.day) ?? index + 1, from: local, to: shifted,
      otherDate: local.slice(0, 10) !== shifted.slice(0, 10),
    }];
  });
}

const factorRefs = (factors: readonly { code: string; segment: string; day: number }[]) =>
  factors.map(({ code, segment, day }) => ({ code, segment, day }));

/**
 * Searching other routes is a k-shortest-path run: about 15 s on a desktop for the 121 000-edge
 * regional graph, so above this size it waits for the user. The assess record does not depend on it.
 */
export const AUTO_ROUTE_SEARCH_EDGES = 20_000;

export interface AssessOptions {
  routeSearch?: boolean;
}

function candidatesOf(input: TripInput, evaluated: Evaluated, region: Region, routeSearch: boolean): WhatIf[] {
  const baseline = evaluated.evaluation;
  const routes = routeSearch ? counterfactual.routeAlternatives(region.graph, baseline, 3, region.navigation) : [];
  const result = counterfactual.counterfactuals({
    baseline,
    routes,
    evaluateTrip: change => model.buildEvaluation(
      { ...evaluated.parsed, trip: counterfactual.applyChange(evaluated.parsed.trip, change) },
      region.graph, { router: change.route?.router ?? evaluated.router }),
  });
  return result.options.flatMap((option): WhatIf[] => {
    const { route, ...values } = option.change;
    const change: TripChange = { ...values, ...(route && { routeId: route.id }) };
    const next = changeInput(input, change);
    const routeId = change.routeId ?? evaluated.routeId;
    const verified = evaluateTrip(next, region, routeId);
    const assessed = headless(next, region, alternativeRouter(verified)).record;
    // Offer only what the app's own record reproduces.
    if (assessed.risk !== option.assessment.level) return [];
    const legs = segmentsOf(verified.evaluation, assessed);
    return [{
      id: [change.routeId, change.departEarlierMinutes, change.waterLiters, change.fuelFraction, change.vehicles]
        .map(value => value ?? "-").join("|"),
      change, input: next, routeId, level: assessed.risk,
      resolved: factorRefs(option.resolved), introduced: factorRefs(option.introduced),
      departures: departureShifts(input, next),
      distanceKm: legs.every(leg => leg.distanceKm !== null)
        ? Math.round(legs.reduce((sum, leg) => sum + leg.distanceKm!, 0) * 10) / 10 : null,
      coverageEstimate: legs.some(leg => leg.coverageEstimate),
    }];
  });
}

/** Planned distance from the start to the first available fuel station, or to the finish. */
function nextFuelKm(evaluation: model.TripEvaluation): number | null {
  const first = evaluation.fuel.intervals.known ? evaluation.fuel.intervals.value[0] : undefined;
  return first?.length_nkm.known ? Math.round(first.length_nkm.value / 1e8) / 10 : null;
}

export function assessInput(
  input: TripInput, region: Region, routeId: string | null = null, options: AssessOptions = {},
): Assessment {
  const routeSearch = options.routeSearch ?? region.graph.edges.length <= AUTO_ROUTE_SEARCH_EDGES;
  const evaluated = evaluateTrip(input, region, routeId);
  const { record: assessed, recordJsonl, calc } = headless(input, region, alternativeRouter(evaluated));
  const segments = segmentsOf(evaluated.evaluation, assessed);
  const known = segments.length > 0 && segments.every(segment => segment.distanceKm !== null && segment.driveMin !== null);
  const total = (pick: (segment: RouteSegment) => number) =>
    Math.round(segments.reduce((sum, segment) => sum + pick(segment), 0) * 10) / 10;
  const lastDay = evaluated.evaluation.days.at(-1);
  const arrival = lastDay?.arrivals.at(-1)?.arrive;
  const { summary_ru, summary_kk, summary_en } = summarize(evaluated.evaluation, {
    level: assessed.risk, factors: assessed.factors, missing_fields: assessed.missing_fields,
  }, buildMitigations(evaluated.evaluation, assessed.factors, region.catalogue));
  return {
    tripId: assessed.trip_id,
    level: assessed.risk,
    hazards: assessed.factors.map(factor => ({
      code: factor.code, segment: factor.segment, day: factor.day, evidence: factor.evidence,
    })),
    mitigations: mitigationsOf(assessed, region),
    missingFields: assessed.missing_fields,
    segments,
    candidates: candidatesOf(input, evaluated, region, routeSearch),
    routeSearch,
    nextFuelKm: nextFuelKm(evaluated.evaluation),
    distanceKm: known ? total(segment => segment.distanceKm!) : null,
    driveMin: known ? total(segment => segment.driveMin!) : null,
    arrival: arrival?.known ? arrival.value.iso : null,
    routeId: evaluated.routeId,
    summaries: { ru: summary_ru, kk: summary_kk, en: summary_en },
    warnings: assessed.warnings.map(warning => warning.message),
    calc,
    recordJsonl,
    dataDate: region.dataDate,
    region: region.kind,
    facts: routeFacts(evaluated.evaluation, region.graph, region.places),
  };
}

/** One leg of the planned route with its own departure and arrival (stops and nights fall between legs). */
export interface PreviewLeg {
  day: number;
  geometry: LonLat[];
  departAt: string;
  arriveAt: string;
}

/** Geometry and timing of the planned route, for lookups that run before the assessment (weather). */
export interface RoutePreview {
  geometry: LonLat[];
  departureAt: string;
  arrivalAt: string;
  /** Every leg, when all of them have geometry and known times. */
  legs?: PreviewLeg[];
}

export function routePreview(input: TripInput, region: Region, routeId: string | null = null): RoutePreview | null {
  const evaluated = evaluateTrip(input, region, routeId);
  const lines = evaluated.evaluation.days.flatMap(day => day.legs.map(leg => geometryOf(leg.edges)));
  const arrive = evaluated.evaluation.days.at(-1)?.arrivals.at(-1)?.arrive;
  const departureAt = String(input.days[0]?.start_at ?? "");
  if (!lines.length || !lines.every(line => line !== undefined) || !arrive?.known || !departureAt) return null;
  const legs = evaluated.evaluation.days.flatMap(day => day.legs.map(leg => {
    const geometry = geometryOf(leg.edges);
    return geometry && leg.depart.known && leg.arrive.known
      ? { day: leg.day, geometry, departAt: leg.depart.value.iso, arriveAt: leg.arrive.value.iso } : null;
  }));
  return {
    geometry: lines.flatMap(line => line!), departureAt, arrivalAt: arrive.value.iso,
    ...(legs.every(leg => leg !== null) ? { legs: legs as PreviewLeg[] } : {}),
  };
}

/** Sunset windows declared in the trip input for one node, oldest first. */
export function inputNightWindows(input: TripInput, node: string) {
  return input.days.flatMap(day => readStops(day.night_windows)).filter(window => window.node === node)
    .flatMap(window => {
      const sunset = Date.parse(String(window.sunset_at ?? ""));
      const sunrise = Date.parse(String(window.next_sunrise_at ?? ""));
      return Number.isFinite(sunset) && Number.isFinite(sunrise) ? [{ sunset, sunrise }] : [];
    }).sort((a, b) => a.sunset - b.sunset);
}

/** The stretch of a polyline between two fractions of its planar length. */
export function sliceLine(line: readonly LonLat[], from: number, to: number): LonLat[] {
  const steps = line.slice(1).map((point, index) => Math.hypot(point[0] - line[index]![0], point[1] - line[index]![1]));
  const total = steps.reduce((sum, step) => sum + step, 0);
  if (line.length < 2 || total === 0 || to <= from) return [];
  const result: LonLat[] = [];
  let travelled = 0;
  steps.forEach((step, index) => {
    const start = travelled / total;
    const end = (travelled + step) / total;
    travelled += step;
    if (end <= from || start >= to || end === start) return;
    const at = (fraction: number): LonLat => {
      const part = (fraction - start) / (end - start);
      const [a, b] = [line[index]!, line[index + 1]!];
      return [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
    };
    if (!result.length) result.push(at(Math.max(from, start)));
    result.push(at(Math.min(to, end)));
  });
  return result;
}

/**
 * The server's zone drawn with the phone's copy of the regional graph: each interval is an edge ID and a metre
 * range along it. Intervals on edges this graph does not have are skipped (counted in `missing`).
 */
export function serverZoneLines(region: Region, intervals: readonly { edge_id: string; from_m: number; to_m: number; priority?: 1 | 2 | 3 }[]) {
  const ranked: { line: LonLat[]; priority: 1 | 2 | 3 }[] = [];
  let missing = 0;
  for (const interval of intervals) {
    const edge = region.graph.edgeById.get(String(interval.edge_id));
    const lengthM = Number(edge?.length_km ?? 0) * 1000;
    const geometry = edge?.geometry;
    if (!edge || !geometry || !(lengthM > 0)) {
      missing += 1;
      continue;
    }
    const line = sliceLine(geometry.map(([lon, lat]): LonLat => [lon, lat]), interval.from_m / lengthM, interval.to_m / lengthM);
    if (line.length > 1) ranked.push({ line, priority: interval.priority ?? 3 });
  }
  return { ranked, missing };
}

/**
 * Evidence for the in-app alert demonstration: the "last confirmed point" is the departure node (a
 * simulated fix) and the zone is what GRAPH reachability allows from it until the alert time.
 */
export function demoSearchEvidence(region: Region, input: TripInput, alertAt: string) {
  const day = input.days[0];
  const nodes = day?.nodes;
  const start = String(day?.start_at ?? "");
  const origin = Array.isArray(nodes) ? String(nodes[0]) : "";
  const coordinates = region.graph.nodes.get(origin)?.coordinates;
  const minutes = (Date.parse(alertAt) - Date.parse(start)) / 60_000;
  if (!coordinates || !(minutes > 0)) return null;
  const csr = routing.fromRoadGraph(region.graph);
  const reached = routing.reachable(csr, { node: region.graph.numericIds ? Number(origin) : origin }, minutes);
  if (!reached) return null;
  const lines = reached.edge_intervals.flatMap(interval => {
    const geometry = region.graph.edgeById.get(String(interval.edge_id))?.geometry;
    const line = geometry ? sliceLine(geometry.map(([lon, lat]): LonLat => [lon, lat]), interval.from_frac, interval.to_frac) : [];
    return line.length > 1 ? [line] : [];
  });
  return {
    point: { position: [coordinates[0], coordinates[1]] as LonLat, at: start, accuracyM: null },
    ...(lines.length && { zone: { lines, computedAt: alertAt } }),
  };
}
