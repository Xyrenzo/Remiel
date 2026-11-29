import { computeDriveMinutes } from "@safetrip/core";
const minutes = computeDriveMinutes([
  { id: "A-B", length_km: 60, surface: "asphalt" },
  { id: "B-C", length_km: 30, surface: "dirt" },
]);
console.log(JSON.stringify({ trip_id: "T-001", drive_minutes: minutes }));
