import type { Language, TextKey } from "../i18n/index.ts";
import type { RouteFacts } from "./route-facts.ts";

export type RecordValue = Record<string, unknown>;
export type LonLat = [longitude: number, latitude: number];
export type Level = "red" | "yellow" | "green" | "insufficient_data";

export interface TripInput extends RecordValue {
  trip_id: string;
  days: RecordValue[];
}

export interface TripForm {
  nodes: string;
  departure: string;
  drive: string;
  fullRange: string;
  fuelPercent: string;
  vehicles: string;
  people: string;
  water: string;
  temperature: string;
  gust: string;
  rain: string;
}

export interface Hazard {
  code: string;
  segment: string;
  day: number;
  evidence: RecordValue;
}

export interface MitigationText {
  code: string;
  factor: string;
  /** Set when one measure applies at several places. */
  segment?: string;
  text: Record<Language, string>;
  status: Record<Language, string>;
}

export interface RouteSegment {
  id: string;
  day: number;
  /** null when unknown; no number is invented. */
  distanceKm: number | null;
  driveMin: number | null;
  arriveAt: string | null;
  edgeIds: string[];
  geometry?: LonLat[];
  fuelGap?: boolean;
  /** undefined = coverage unverified. */
  coverageGap?: boolean;
  /** Coverage on this segment relies on an inferred (modelled) attribute. */
  coverageEstimate?: boolean;
  risk?: boolean;
}

export interface TripChange {
  departEarlierMinutes?: number;
  waterLiters?: number;
  fuelFraction?: number;
  vehicles?: number;
  routeId?: string;
}

export interface FactorRef {
  code: string;
  segment: string;
  day: number;
}

export interface DepartureShift {
  day: number;
  from: string;
  to: string;
  /** The suggested departure falls on another calendar date. */
  otherDate: boolean;
}

export interface WhatIf {
  id: string;
  change: TripChange;
  input: TripInput;
  routeId: string | null;
  /** Level of the re-assessed trip. */
  level: Level;
  resolved: FactorRef[];
  introduced: FactorRef[];
  departures: DepartureShift[];
  distanceKm: number | null;
  coverageEstimate: boolean;
}

export interface Assessment {
  tripId: string;
  level: Level;
  hazards: Hazard[];
  mitigations: MitigationText[];
  missingFields: string[];
  segments: RouteSegment[];
  distanceKm: number | null;
  driveMin: number | null;
  arrival: string | null;
  candidates: WhatIf[];
  /** false: other routes were not searched yet (large graph). */
  routeSearch: boolean;
  /** Distance to the first available fuel stop or the finish; null when the route is unknown. */
  nextFuelKm: number | null;
  routeId: string | null;
  summaries: Record<Language, string>;
  warnings: string[];
  calc: { ref: string }[];
  /** The exact line `safetrip assess` writes for this input and road graph. */
  recordJsonl: string;
  dataDate: string | null;
  region: "practice" | "imported" | "bundled";
  /** App-side view of the route (signal stretches, unknown attributes, sunset). Not part of the record. */
  facts?: RouteFacts;
}


export function asRecord(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue : undefined;
}

export function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function readNumber(value: string): number | null {
  return value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
}

export function readStops(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.flatMap(item => {
    const record = asRecord(item);
    return record ? [record] : [];
  }) : [];
}

export function readNodes(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

export function formatTripTime(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return atUtcPlus5(Date.parse(value)).slice(0, 16).replace("T", " ");
}

export function atUtcPlus5(epochMs: number): string {
  return new Date(epochMs + 5 * 3600_000).toISOString().slice(0, 19) + "+05:00";
}

export function localToTripTime(value: string): string | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(value)) return null;
  const iso = `${value}+05:00`;
  if (!Number.isFinite(Date.parse(iso)) || atUtcPlus5(Date.parse(iso)).slice(0, 16) !== value.slice(0, 16)) {
    return null;
  }
  return iso;
}

function tripTimeToLocal(value: unknown): string {
  return typeof value === "string" ? formatTripTime(value).replace(" ", "T") : "";
}

function numberText(value: unknown): string {
  return String(asNumber(value) ?? "");
}

export function toTripForm(trip: TripInput): TripForm {
  const day = trip.days[0];
  const vehicle = asRecord(trip.vehicle);
  const weather = asRecord(trip.weather);
  const fuel = asNumber(vehicle?.fuel_fraction);
  return {
    nodes: readNodes(day?.nodes).join(", "),
    departure: tripTimeToLocal(day?.start_at),
    drive: asText(vehicle?.drive),
    fullRange: numberText(vehicle?.full_range_km),
    fuelPercent: fuel === undefined ? "" : String(fuel * 100),
    vehicles: numberText(trip.vehicles),
    people: numberText(trip.people),
    water: numberText(trip.water_l),
    temperature: numberText(weather?.temp_c),
    gust: numberText(weather?.gust_m_s),
    rain: numberText(weather?.rain_72h_mm),
  };
}

export function withTripForm(input: TripInput, form: TripForm): TripInput {
  const initial = toTripForm(input);
  const trip = structuredClone(input);
  if (initial.nodes !== form.nodes || initial.departure !== form.departure) {
    const day = trip.days[0] ?? { day: 1 };
    if (initial.nodes !== form.nodes) day.nodes = form.nodes.split(",").map(id => id.trim()).filter(Boolean);
    if (initial.departure !== form.departure) day.start_at = localToTripTime(form.departure);
    trip.days[0] = day;
  }

  const vehicle = { ...asRecord(trip.vehicle) };
  if (initial.drive !== form.drive) vehicle.drive = form.drive || null;
  if (initial.fullRange !== form.fullRange) vehicle.full_range_km = readNumber(form.fullRange);
  if (initial.fuelPercent !== form.fuelPercent) {
    const fuel = readNumber(form.fuelPercent);
    vehicle.fuel_fraction = fuel === null ? null : fuel / 100;
  }
  if (Object.keys(vehicle).length) trip.vehicle = vehicle;

  if (initial.vehicles !== form.vehicles) trip.vehicles = readNumber(form.vehicles);
  if (initial.people !== form.people) trip.people = readNumber(form.people);
  if (initial.water !== form.water) trip.water_l = readNumber(form.water);
  if (initial.temperature !== form.temperature || initial.gust !== form.gust || initial.rain !== form.rain) {
    const weather = { ...asRecord(trip.weather) };
    if (initial.temperature !== form.temperature) weather.temp_c = readNumber(form.temperature);
    if (initial.gust !== form.gust) weather.gust_m_s = readNumber(form.gust);
    if (initial.rain !== form.rain) weather.rain_72h_mm = readNumber(form.rain);
    trip.weather = weather;
  }
  return trip;
}

export function parseTrip(source: string): TripInput {
  const decoded: unknown = JSON.parse(source.replace(/^\uFEFF/, ""));
  const object = asRecord(Array.isArray(decoded) && decoded.length === 1 ? decoded[0] : decoded);
  if (!object || !asText(object.trip_id).trim() || !Array.isArray(object.days)
      || !object.days.every(day => asRecord(day))) {
    throw new Error("Expected one trip object with trip_id and a days array");
  }
  return object as TripInput;
}

const hazardLabels = new Set<string>([
  "fuel_gap", "no_coverage_long", "sor_wet", "after_sunset", "heat_water", "single_vehicle_offroad",
  "vehicle_mismatch", "long_drive", "wind_dust", "cliff_camp", "permit_required", "sacred_site_rules",
]);

export function hazardLabel(code: string): TextKey | undefined {
  return hazardLabels.has(code) ? code as TextKey : undefined;
}

export const levelLabels = {
  red: "risk_red", yellow: "risk_yellow", green: "risk_green", insufficient_data: "risk_insufficient_data",
} as const satisfies Record<Level, TextKey>;
