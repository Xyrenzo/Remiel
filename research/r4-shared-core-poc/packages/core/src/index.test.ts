import { test } from "node:test";
import assert from "node:assert/strict";
import { computeDriveMinutes } from "./index.ts";

test("T-001: 60 km asphalt + 30 km dirt = 120 min", () => {
  assert.equal(computeDriveMinutes([
    { id: "A-B", length_km: 60, surface: "asphalt" },
    { id: "B-C", length_km: 30, surface: "dirt" },
  ]), 120);
});
