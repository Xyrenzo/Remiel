// ТЗ practice scenario T-001 (fictional nodes A, B, C). Tests only; the app never shows it.
import type { TripInput } from "../domain/trip.ts";

export const demoTrip: TripInput = {
  trip_id: "T-001",
  days: [{
    day: 1,
    nodes: ["A", "C"],
    start_at: "2026-11-28T14:00:00+05:00",
    stops: [],
    night_windows: [{
      node: "C",
      sunset_at: "2026-11-28T17:00:00+05:00",
      next_sunrise_at: "2026-11-29T08:00:00+05:00",
    }],
  }],
  vehicle: { drive: "4WD", full_range_km: 200, fuel_fraction: 0.5 },
  vehicles: 1,
  people: 2,
  water_l: 12,
  weather: { temp_c: 18, gust_m_s: 3, rain_72h_mm: 0 },
};
