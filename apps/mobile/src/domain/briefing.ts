// How the app explains an assessment. The level and factors are the competition record's; this module
// only sorts them for a traveller: real hazards, preparation items (things to arrange before leaving,
// such as a long stretch without signal), what is already in place, and what the data does not know.
// Every "in place" line is derived from the trip input or the record, never assumed.
import { asNumber, asRecord, asText } from "./trip.ts";
import type { Assessment, Hazard, TripInput } from "./trip.ts";
import type { AttributeShare } from "./route-facts.ts";

/** Factors that ask for preparation rather than signal a danger on the road. */
export const PREPARATION_CODES: ReadonlySet<string> = new Set(["no_coverage_long", "sacred_site_rules", "permit_required"]);

export type DriverKind = "hazard" | "preparation";

export interface Driver extends Hazard {
  kind: DriverKind;
}

export type SatisfiedCode = "water" | "four_wd" | "convoy" | "fuel" | "daylight" | "drive_time" | "weather_calm";

export interface Satisfied {
  code: SatisfiedCode;
  values: Record<string, string | number>;
}

export interface UnknownData {
  key: AttributeShare["key"];
  /** `unknown`: no value at all; `inferred`: a model estimate. */
  status: "unknown" | "inferred";
  km: number;
  source: string | null;
}

export interface Briefing {
  hazards: Driver[];
  preparation: Driver[];
  satisfied: Satisfied[];
  unknowns: UnknownData[];
  /** Why the level is what it is, in one key. */
  reason: "green" | "preparationOnly" | "hazards" | "insufficient";
}

const WATER_L_PER_PERSON_DAY = 5;
const LONG_DRIVE_MIN = 480;
const GUST_LIMIT = 15;
const RAIN_LIMIT = 5;
const HEAT_LIMIT = 38;

const round1 = (value: number) => Math.round(value * 10) / 10;

export function briefing(result: Assessment, input: TripInput): Briefing {
  const drivers = result.hazards.map((hazard): Driver => ({
    ...hazard, kind: PREPARATION_CODES.has(hazard.code) ? "preparation" : "hazard",
  }));
  const hazards = drivers.filter(driver => driver.kind === "hazard");
  const preparation = drivers.filter(driver => driver.kind === "preparation");
  const codes = new Set(result.hazards.map(hazard => hazard.code));
  const satisfied: Satisfied[] = [];

  const people = asNumber(input.people);
  const water = asNumber(input.water_l);
  const days = Math.max(1, input.days.length);
  if (people && people > 0 && water !== undefined && !codes.has("heat_water")) {
    const perDay = round1(water / people / days);
    if (perDay >= WATER_L_PER_PERSON_DAY) satisfied.push({ code: "water", values: { water, people, perDay, limit: WATER_L_PER_PERSON_DAY } });
  }

  const vehicle = asRecord(input.vehicle);
  const drive = asText(vehicle?.drive).toUpperCase();
  if (["4WD", "AWD", "4X4"].includes(drive) && !codes.has("vehicle_mismatch")) satisfied.push({ code: "four_wd", values: { drive } });

  const vehicles = asNumber(input.vehicles);
  if (vehicles !== undefined && vehicles >= 2) satisfied.push({ code: "convoy", values: { vehicles } });

  const longest = result.facts?.longestFuelKm ?? null;
  if (!codes.has("fuel_gap") && longest !== null && result.distanceKm !== null && asNumber(vehicle?.full_range_km) !== undefined) {
    satisfied.push({ code: "fuel", values: { longest } });
  }

  const sunset = result.facts?.sunsetAt ?? null;
  if (!codes.has("after_sunset") && result.arrival && sunset && Date.parse(result.arrival) < Date.parse(sunset)) {
    satisfied.push({ code: "daylight", values: { arrival: result.arrival, sunset } });
  }

  if (!codes.has("long_drive") && result.driveMin !== null && result.facts?.days === 1 && result.driveMin <= LONG_DRIVE_MIN) {
    satisfied.push({ code: "drive_time", values: { minutes: Math.round(result.driveMin), limit: LONG_DRIVE_MIN / 60 } });
  }

  const weather = asRecord(input.weather);
  const gust = asNumber(weather?.gust_m_s);
  const rain = asNumber(weather?.rain_72h_mm);
  const temp = asNumber(weather?.temp_c);
  if (gust !== undefined && rain !== undefined && temp !== undefined && gust <= GUST_LIMIT && rain <= RAIN_LIMIT && temp <= HEAT_LIMIT
      && !codes.has("wind_dust") && !codes.has("sor_wet") && !codes.has("heat_water")) {
    satisfied.push({ code: "weather_calm", values: { gust, rain, temp } });
  }

  const unknowns: UnknownData[] = [];
  for (const share of result.facts?.attributes ?? []) {
    if (share.km.unknown >= 1) unknowns.push({ key: share.key, status: "unknown", km: share.km.unknown, source: null });
    if (share.km.inferred >= 1) unknowns.push({ key: share.key, status: "inferred", km: share.km.inferred, source: share.inferredSource });
  }

  const reason = result.level === "insufficient_data" ? "insufficient"
    : hazards.length ? "hazards" : preparation.length ? "preparationOnly" : "green";
  return { hazards, preparation, satisfied, unknowns, reason };
}
