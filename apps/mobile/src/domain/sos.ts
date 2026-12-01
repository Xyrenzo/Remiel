import { buildSos } from "@remiel/core/sos";
import { localToTripTime, readNumber } from "./trip.ts";

export interface SosDraft {
  latitude: string;
  longitude: string;
  people: string;
  vehicle: string;
  water: string;
  incident: string;
  returnTime: string;
}

export interface PreparedSos {
  body: string;
  returnAt: string | null;
  missing: string[];
  /** Supplied fields shortened to fit one SMS. */
  truncated: string[];
}

export const emptyDraft: SosDraft = {
  latitude: "", longitude: "", people: "", vehicle: "", water: "", incident: "", returnTime: "",
};

/** The message comes from @remiel/core (`safetrip sos`): GSM-7 ASCII, at most 160 characters.
 * Only coordinates are mandatory; other blank fields are reported in `missing` and never invented. */
export function prepareSos(draft: SosDraft): PreparedSos | undefined {
  const latitude = readNumber(draft.latitude);
  const longitude = readNumber(draft.longitude);
  if (latitude === null || longitude === null) return undefined;
  const people = readNumber(draft.people);
  const water = readNumber(draft.water);
  const returnAt = localToTripTime(draft.returnTime);
  const result = buildSos({
    description: draft.incident,
    coordinates: [round(longitude), round(latitude)],
    ...(people !== null && { people }),
    ...(draft.vehicle.trim() && { vehicle: draft.vehicle }),
    ...(water !== null && water >= 0 && { water_l: draft.water.trim() }),
    ...(returnAt && { checkin_at: returnAt }),
  });
  if (result.status !== "prepared") return undefined;
  return { body: result.text, returnAt, missing: result.missing, truncated: result.truncated };
}

function round(value: number): number {
  return Math.round(value * 100_000) / 100_000;
}

export function smsUrl(body: string): string {
  // Recipient is left empty and the SMS application owns the send action.
  return `sms:?body=${encodeURIComponent(body)}`;
}

export const sosStorageKey = "remiel.sos.v1";

export function readSos(storage: Pick<Storage, "getItem">): { draft: SosDraft; prepared?: PreparedSos } {
  try {
    const raw = JSON.parse(storage.getItem(sosStorageKey) ?? "null") as { draft?: Partial<SosDraft>; prepared?: boolean } | null;
    const draft = { ...emptyDraft };
    for (const key of Object.keys(draft) as (keyof SosDraft)[]) {
      const value = raw?.draft?.[key];
      if (typeof value === "string") draft[key] = value;
    }
    return { draft, prepared: raw?.prepared ? prepareSos(draft) : undefined };
  } catch {
    return { draft: { ...emptyDraft } };
  }
}
