import type {
  Reading, TelemetryKey, VehicleAdvice, VehicleAdviceOptions, VehicleRangeEstimate, VehicleWarning,
} from "../../contracts/src/vehicle.ts";

type Batch = ReadonlyArray<Reading>;
type NumericReading = Extract<Reading, { value: number }>;

const WINDOW_MS = 60_000;
const FRESH_MS = 15_000;
const MIN_DRIVING_SPEED_KMH = 15;
const LOW_FUEL_PCT = 15;

const positive = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

function reading(batch: Batch, key: TelemetryKey, nowMs: number, maxAgeMs: number): NumericReading | null {
  const sample = batch.findLast(candidate => candidate.key === key);
  return sample && sample.value !== null && Number.isFinite(sample.value) &&
    sample.ts <= nowMs && nowMs - sample.ts <= maxAgeMs ? sample : null;
}

/** At most one observation per sensor and timestamp. Manual values persist until cleared. */
function previousReadings(history: ReadonlyArray<Batch>, sample: NumericReading, nowMs: number): number[] {
  const values = new Map<number, number>();
  for (const batch of history) {
    const previous = reading(batch, sample.key, nowMs, WINDOW_MS);
    if (previous && previous.source === sample.source && previous.ts < sample.ts) {
      values.set(previous.ts, previous.value);
    }
  }
  return [...values.values()];
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}

function measuredConsumption(history: ReadonlyArray<Batch>, source: Reading["source"], nowMs: number): number | null {
  if (source === "manual") return null;
  const byTime = new Map<number, number>();
  for (const batch of history) {
    const speed = reading(batch, "speed_kmh", nowMs, WINDOW_MS);
    const rate = reading(batch, "fuel_rate_lph", nowMs, WINDOW_MS);
    if (!speed || !rate || speed.source !== source || rate.source !== source ||
        speed.value < MIN_DRIVING_SPEED_KMH || rate.value <= 0 || Math.abs(rate.ts - speed.ts) > 5_000) continue;
    byTime.set(rate.ts, 100 * rate.value / speed.value);
  }
  return byTime.size >= 5 ? median([...byTime.values()]) : null;
}

function estimateRange(
  history: ReadonlyArray<Batch>, fuel: NumericReading | null, options: VehicleAdviceOptions,
): VehicleRangeEstimate {
  if (!fuel || fuel.value < 0 || fuel.value > 100) {
    return { status: "unknown", source: fuel?.source ?? null, method: null, confidence: null, reason: "fuel_level_unavailable" };
  }
  const { profile, nowMs } = options;
  const recentLevels = fuel.source === "manual" ? [] : previousReadings(history, fuel, nowMs).filter(value => value >= 0 && value <= 100);
  const fuelLevelPct = median([...recentLevels, fuel.value]);
  const measured = measuredConsumption(history, fuel.source, nowMs);
  const entered = profile?.consumptionLPer100Km;
  const consumption = measured ?? (positive(entered) ? entered : null);
  const tank = profile?.tankLitres;
  const fullRange = profile?.fullRangeKm;
  const fromConsumption = positive(tank) && positive(consumption);
  const remainingKm = fromConsumption ? fuelLevelPct * tank / consumption
    : positive(fullRange) ? fuelLevelPct * fullRange / 100 : null;
  if (remainingKm === null || !Number.isFinite(remainingKm / 0.85)) {
    return { status: "unknown", source: fuel.source, method: null, confidence: null, reason: "range_profile_unavailable" };
  }
  const intervalKm = { lower: remainingKm / 1.15, upper: remainingKm / 0.85 };
  return {
    status: "inferred",
    source: fuel.source,
    method: fromConsumption ? (measured === null ? "entered_consumption" : "obd_fuel_rate") : "entered_full_range",
    confidence: fromConsumption && measured !== null && recentLevels.length >= 4 ? "medium" : "low",
    fuelLevelPct,
    consumptionLPer100Km: fromConsumption ? consumption : null,
    remainingKm,
    intervalKm,
    planningKm: intervalKm.lower * 0.8,
  };
}

// Minimum deviations keep PID quantization and ordinary sensor noise from triggering alerts.
// The absolute-deviation floor also covers stable baselines for which MAD is zero.
const OUTLIER_FLOORS = { coolant_c: 8, fuel_level_pct: 12, ecu_voltage_v: 0.8, adapter_voltage_v: 0.8 } as const;

/** Pure advisory assessment. Keep each history to a single vehicle and provider session. */
export function evaluateVehicleAdvice(history: ReadonlyArray<Batch>, options: VehicleAdviceOptions): VehicleAdvice {
  const latest = history.at(-1) ?? [];
  const { nowMs, distanceKm } = options;
  const get = (key: TelemetryKey) => reading(
    latest, key, nowMs, latest.findLast(sample => sample.key === key)?.source === "manual" ? Infinity : FRESH_MS,
  );
  const fuel = get("fuel_level_pct");
  const range = estimateRange(history, fuel, options);
  const coolant = get("coolant_c");
  const voltage = get("ecu_voltage_v") ?? get("adapter_voltage_v");
  const rpm = get("rpm");
  const warnings: VehicleWarning[] = [];
  function warn(code: "low_fuel" | "high_coolant" | "low_running_voltage" | "telemetry_outlier", sample: NumericReading) {
    warnings.push({ code, severity: "caution", key: sample.key, value: sample.value, source: sample.source });
  }
  if (fuel && fuel.value >= 0 && (range.status === "inferred" ? range.fuelLevelPct : fuel.value) <= LOW_FUEL_PCT) warn("low_fuel", fuel);
  if (coolant && coolant.value >= 110) warn("high_coolant", coolant);
  if (rpm && rpm.value > 0 && voltage && voltage.source === rpm.source && voltage.value < 11.5) warn("low_running_voltage", voltage);
  if (range.status === "inferred" && positive(distanceKm) && range.planningKm < distanceKm) {
    warnings.push({ code: "range_shortfall", severity: "caution", source: range.source, planningKm: range.planningKm, distanceKm });
  }

  for (const [key, floor] of Object.entries(OUTLIER_FLOORS) as [keyof typeof OUTLIER_FLOORS, number][]) {
    const sample = get(key);
    if (!sample || sample.source === "manual") continue;
    const previous = previousReadings(history, sample, nowMs);
    if (previous.length < 5) continue;
    const center = median(previous);
    const mad = median(previous.map(value => Math.abs(value - center)));
    const delta = Math.abs(sample.value - center);
    if (delta >= floor && (mad === 0 || 0.6745 * delta / mad >= 3.5)) warn("telemetry_outlier", sample);
  }
  return { range, warnings };
}
