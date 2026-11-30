import type { VehicleRangeProfile } from "@remiel/vehicle";
import { readNumber } from "./trip.ts";

/** Range inputs typed on the vehicle screen. */
export interface VehicleProfileForm {
  fullRange: string;
  tank: string;
  consumption: string;
}

export const emptyProfile: VehicleProfileForm = { fullRange: "", tank: "", consumption: "" };

/** The trip's full-tank range is the fallback; an empty field stays unknown. */
export function rangeProfile(form: VehicleProfileForm, tripRangeKm: number | null): VehicleRangeProfile {
  return {
    fullRangeKm: readNumber(form.fullRange) ?? tripRangeKm,
    tankLitres: readNumber(form.tank),
    consumptionLPer100Km: readNumber(form.consumption),
  };
}
