import { computeDriveMinutes } from "@safetrip/core";
document.getElementById("out")!.textContent = "drive_minutes=" + computeDriveMinutes([
  { id: "A-B", length_km: 60, surface: "asphalt" },
  { id: "B-C", length_km: 30, surface: "dirt" },
]);
