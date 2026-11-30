// The traveller's plan as the app edits it, and its translation into a competition trip record.
// Empty fields stay empty (null in the record), so the assessment reports them as missing instead of
// using an invented value.
import { atUtcPlus5, localToTripTime, readNodes, readNumber, toTripForm } from "./trip.ts";
import type { LonLat, TripInput } from "./trip.ts";
import type { PlanDefaults } from "./settings.ts";

export type Endpoint =
  /** Current GPS position, snapped to the nearest road node (`km` away). */
  | { kind: "gps"; node: string; km: number; at: LonLat; accuracyM: number | null; atMs: number }
  /** A knowledge-base place that names a graph node. */
  | { kind: "place"; id: string; node: string }
  /** A raw graph node (imported trips). */
  | { kind: "node"; node: string };

export interface Plan extends PlanDefaults {
  from: Endpoint | null;
  to: Endpoint | null;
  /** Local UTC+5 date-time, `YYYY-MM-DDTHH:mm`. */
  departure: string;
  temperature: string;
  gust: string;
  rain: string;
}

export type PlanField = "from" | "to" | "departure" | "drive" | "fullRange" | "fuelPercent" | "vehicles" | "people"
  | "water" | "temperature" | "gust" | "rain";

/** Next quarter hour in UTC+5, as a local date-time. */
export function defaultDeparture(nowMs: number): string {
  const quarter = 15 * 60_000;
  return atUtcPlus5(Math.ceil((nowMs + 5 * 60_000) / quarter) * quarter).slice(0, 16);
}

export function newPlan(defaults: PlanDefaults, nowMs: number): Plan {
  return { ...defaults, from: null, to: null, departure: defaultDeparture(nowMs), temperature: "", gust: "", rain: "" };
}

/** Trip ID from the departure: stable while the traveller edits other fields. */
export function tripId(departure: string): string {
  const digits = departure.replace(/[^0-9]/g, "");
  return digits.length >= 12 ? `TRIP-${digits.slice(0, 8)}-${digits.slice(8, 12)}` : "TRIP";
}

export function buildTrip(plan: Plan): TripInput | null {
  if (!plan.from || !plan.to) return null;
  const fuel = readNumber(plan.fuelPercent);
  return {
    trip_id: tripId(plan.departure),
    days: [{ day: 1, nodes: [plan.from.node, plan.to.node], start_at: localToTripTime(plan.departure), stops: [] }],
    vehicle: { drive: plan.drive || null, full_range_km: readNumber(plan.fullRange), fuel_fraction: fuel === null ? null : fuel / 100 },
    vehicles: readNumber(plan.vehicles),
    people: readNumber(plan.people),
    water_l: readNumber(plan.water),
    weather: { temp_c: readNumber(plan.temperature), gust_m_s: readNumber(plan.gust), rain_72h_mm: readNumber(plan.rain) },
  };
}

/** Plan fields from a trip record (a what-if change or an imported file). Endpoints are kept when the nodes match. */
export function planFromInput(input: TripInput, previous: Plan): Plan {
  const form = toTripForm(input);
  const nodes = readNodes(input.days[0]?.nodes);
  const endpoint = (node: string | undefined, current: Endpoint | null): Endpoint | null =>
    !node ? null : current?.node === node ? current : { kind: "node", node };
  return {
    ...previous,
    from: endpoint(nodes[0], previous.from), to: endpoint(nodes.at(-1), previous.to),
    departure: form.departure, drive: form.drive, fullRange: form.fullRange, fuelPercent: form.fuelPercent,
    vehicles: form.vehicles, people: form.people, water: form.water,
    temperature: form.temperature, gust: form.gust, rain: form.rain,
  };
}

/** Fields that are empty or invalid; the assessment would report them as missing data. */
export function planMissing(plan: Plan): PlanField[] {
  const empty = (value: string) => readNumber(value) === null;
  const missing: PlanField[] = [];
  if (!plan.from) missing.push("from");
  if (!plan.to) missing.push("to");
  if (!localToTripTime(plan.departure)) missing.push("departure");
  if (!plan.drive) missing.push("drive");
  for (const key of ["fullRange", "fuelPercent", "vehicles", "people", "water", "temperature", "gust", "rain"] as const) {
    if (empty(plan[key])) missing.push(key);
  }
  return missing;
}

export function defaultsOf(plan: Plan): PlanDefaults {
  return {
    drive: plan.drive, fullRange: plan.fullRange, fuelPercent: plan.fuelPercent,
    vehicles: plan.vehicles, people: plan.people, water: plan.water,
  };
}
