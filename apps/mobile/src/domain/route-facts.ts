// Facts about the assessed route that the app shows next to the competition record: where the long
// stretches without signal are, how much of the route has unknown or inferred attributes, and the
// sunset at the destination. Read-only views of the core evaluation; nothing here changes the record.
import type { AskKbPlace } from "@remiel/ai";
import { parse } from "@remiel/core";
import type { model } from "@remiel/core";
import type { LonLat } from "./trip.ts";

type Evaluation = model.TripEvaluation;
type Visit = readonly model.EdgeVisit[];

export type AttributeKey = "requires_4wd" | "sor" | "restricted" | "offroad" | "no_coverage" | "surface";
export type AttributeStatus = "observed" | "inferred" | "unknown";

export interface AttributeShare {
  key: AttributeKey;
  /** Route kilometres per provenance status (one decimal). */
  km: Record<AttributeStatus, number>;
  /** Kilometres where the flag is true (observed or inferred). Not used for `surface`. */
  flaggedKm: number;
  /** Source of the inferred values when the edges state one. */
  inferredSource: string | null;
}

/** A named reference point near a route position. */
export interface NearPlace {
  placeId: string;
  /** Straight-line distance from the route position, km (one decimal). */
  km: number;
}

export interface CoverageStretch {
  km: number | null;
  driveMin: number | null;
  from: LonLat | null;
  to: LonLat | null;
  fromPlace: NearPlace | null;
  toPlace: NearPlace | null;
  status: AttributeStatus;
  source: string | null;
}

export interface RouteFacts {
  /** Stretches without coverage longer than the ТЗ threshold (> 100 km or > 120 min). */
  coverageStretches: CoverageStretch[];
  attributes: AttributeShare[];
  /** Longest planned distance between fuel stations (or to the finish), km. */
  longestFuelKm: number | null;
  /** Sunset at the destination on the arrival day, when known. */
  sunsetAt: string | null;
  /** Number of days in the trip input. */
  days: number;
}

const NKM_PER_KM = 1e9;
const NS_PER_MIN = 60e9;
const round1 = (value: number) => Math.round(value * 10) / 10;

/** KB types usable as orientation points ("between Aktau and Beket-Ata"). */
const landmarkTypes = new Set(["settlement", "sacred_site", "natural_landmark", "viewpoint", "attraction", "museum", "heritage_site"]);

export function haversineKm(a: LonLat, b: LonLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function nearestLandmark(places: readonly AskKbPlace[], at: LonLat, maxKm = 60): NearPlace | null {
  let best: NearPlace | null = null;
  for (const place of places as readonly (AskKbPlace & { type?: string; coordinates?: number[] })[]) {
    const coordinates = place.coordinates;
    if (!landmarkTypes.has(place.type ?? "") || !Array.isArray(coordinates) || coordinates.length < 2) continue;
    const km = haversineKm(at, [coordinates[0]!, coordinates[1]!]);
    if (km <= maxKm && (!best || km < best.km)) best = { placeId: place.id, km: round1(km) };
  }
  return best;
}

function statusOf(visit: Visit[number], key: AttributeKey): AttributeStatus {
  if (key !== "surface") {
    const flag = visit.flags[key];
    if (!flag.known || visit.edge.defaulted_flags.includes(key)) return "unknown";
  } else if (!visit.surface.known) {
    return "unknown";
  }
  // No provenance record: the graph value is used as given, as in the engine's coverage view.
  return parse.provenanceStatus(visit.provenance, key) ?? "observed";
}

function sourceOf(visit: Visit[number], key: AttributeKey): string | null {
  const record = (visit.provenance as Record<string, unknown> | undefined)?.[key];
  const source = record && typeof record === "object" ? (record as { source?: unknown }).source : undefined;
  return typeof source === "string" && source.trim() ? source : null;
}

function coordinatesOf(graph: parse.RoadGraph, node: string): LonLat | null {
  const point = graph.nodes.get(node)?.coordinates;
  return point ? [point[0], point[1]] : null;
}

export function routeFacts(evaluation: Evaluation, graph: parse.RoadGraph, places: readonly AskKbPlace[]): RouteFacts {
  const visits: Visit = evaluation.edges.known ? evaluation.edges.value : [];
  const keys: AttributeKey[] = ["requires_4wd", "sor", "restricted", "offroad", "no_coverage", "surface"];
  const attributes = keys.map((key): AttributeShare => {
    const km: Record<AttributeStatus, number> = { observed: 0, inferred: 0, unknown: 0 };
    let flaggedKm = 0;
    let inferredSource: string | null = null;
    for (const visit of visits) {
      const length = visit.length_nkm.known ? visit.length_nkm.value / NKM_PER_KM : 0;
      const status = statusOf(visit, key);
      km[status] += length;
      if (status === "inferred") inferredSource ??= sourceOf(visit, key);
      if (key !== "surface") {
        const flag = visit.flags[key];
        if (flag.known && flag.value && status !== "unknown") flaggedKm += length;
      }
    }
    return {
      key, flaggedKm: round1(flaggedKm), inferredSource,
      km: { observed: round1(km.observed), inferred: round1(km.inferred), unknown: round1(km.unknown) },
    };
  });

  const gaps = evaluation.coverage_gaps.known ? evaluation.coverage_gaps.value : [];
  const coverageStretches = gaps.flatMap((gap): CoverageStretch[] => {
    const km = gap.length_nkm.known ? gap.length_nkm.value / NKM_PER_KM : null;
    const minutes = gap.drive_ns.known ? gap.drive_ns.value / NS_PER_MIN : null;
    if (!((km ?? 0) > 100 || (minutes ?? 0) > 120)) return [];
    const stretch = visits.slice(gap.first_seq, gap.last_seq + 1);
    const statuses = stretch.map(visit => statusOf(visit, "no_coverage"));
    const status: AttributeStatus = statuses.includes("unknown") ? "unknown" : statuses.includes("inferred") ? "inferred" : "observed";
    const from = coordinatesOf(graph, gap.start_node);
    const to = coordinatesOf(graph, gap.end_node);
    const sample = stretch.find(visit => statusOf(visit, "no_coverage") === status);
    return [{
      km: km === null ? null : round1(km), driveMin: minutes === null ? null : Math.round(minutes),
      from, to, status, source: sample ? sourceOf(sample, "no_coverage") : null,
      fromPlace: from ? nearestLandmark(places, from) : null, toPlace: to ? nearestLandmark(places, to) : null,
    }];
  });

  const intervals = evaluation.fuel.intervals.known ? evaluation.fuel.intervals.value : [];
  const fuelLengths = intervals.flatMap(interval => interval.length_nkm.known ? [interval.length_nkm.value / NKM_PER_KM] : []);
  const longestFuelKm = fuelLengths.length === intervals.length && intervals.length ? round1(Math.max(...fuelLengths)) : null;

  let sunsetAt: string | null = null;
  const end = evaluation.days.at(-1)?.arrivals.at(-1);
  if (end?.arrive.known && end.night_windows.known) {
    const arrival = end.arrive.value.t;
    const windows = [...end.night_windows.value].sort((a, b) => (a.sunset.t < b.sunset.t ? -1 : 1));
    const window = windows.find(candidate => candidate.next_sunrise.t > arrival) ?? windows.at(-1);
    sunsetAt = window?.sunset.iso ?? null;
  }

  return { coverageStretches, attributes, longestFuelKm, sunsetAt, days: evaluation.days.length };
}
