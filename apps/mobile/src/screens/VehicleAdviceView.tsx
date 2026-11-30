// Range advice and sensor warnings, shared by the vehicle screen and the planner card. Planner advice
// only: it is shown beside the competition assessment and never fed into it.
import type { Translate } from "../i18n/index.ts";
import { formatTripTime, atUtcPlus5 } from "../domain/trip.ts";
import { rangeProfile } from "../domain/vehicle-profile.ts";
import type { VehicleProfileForm } from "../domain/vehicle-profile.ts";
import { adviceFor } from "../domain/vehicle-session.ts";
import type { VehicleFrame } from "../domain/vehicle-session.ts";
import { DataList, Notice } from "../ui.tsx";

export function VehicleAdviceView({ t, frame, profile, tripRangeKm, nextFuelKm, nowMs }: {
  t: Translate; frame: VehicleFrame; profile: VehicleProfileForm;
  tripRangeKm: number | null; nextFuelKm: number | null; nowMs: number;
}) {
  const sample = frame.sample;
  if (!sample) return <p className="muted">{t("vehicleNoSample")}</p>;
  const { range, warnings } = adviceFor(sample, rangeProfile(profile, tripRangeKm), nextFuelKm, nowMs);
  const time = formatTripTime(atUtcPlus5(sample.atMs));
  const live = frame.link === "connected" || frame.link === "degraded";
  const when = sample.mode === "manual" ? t("vehicleAdviceManual")
    : sample.mode === "replay" ? t("vehicleAdviceReplay", { time })
      : t(live ? "vehicleAdviceLive" : "vehicleAdviceSnapshot", { time });
  const km = (value: number) => t("km", { value: Math.round(value) });

  return <div data-vehicle-advice>
    <p className="muted">{when}</p>
    {sample.synthetic && <p className="muted">{t("vehicleSynthetic")}</p>}
    <p className="metric-label">{t("vehiclePlanning")}</p>
    <output className="metric">{range.status === "inferred" ? km(range.planningKm) : t("unknown")}</output>
    {range.status === "inferred" ? <>
      <p>{t("vehicleInterval", { low: Math.round(range.intervalKm.lower), high: Math.round(range.intervalKm.upper) })}</p>
      <DataList rows={[
        [t("vehicleMethod"), t(`method_${range.method}`)],
        [t("vehicleConfidence"), t(`confidence_${range.confidence}`)],
        [t("vehicleNextFuel"), nextFuelKm === null ? t("unknown") : km(nextFuelKm)],
      ]} />
      <p className="muted">{t("vehicleEstimate")}</p>
    </> : <p className="muted">{t(`range_${range.reason}`)}</p>}
    {warnings.map(warning => <Notice key={`${warning.code}-${"key" in warning ? warning.key : ""}`}
      error={warning.code !== "telemetry_outlier"}>
      <span data-warning={warning.code}>{warning.code === "range_shortfall"
        ? t("warn_range_shortfall", { planning: Math.round(warning.planningKm), distance: Math.round(warning.distanceKm) })
        : t(`warn_${warning.code}`, { value: warning.value, name: t(`reading_${warning.key}`) })}</span>
    </Notice>)}
    {!warnings.length && <p className="muted">{t("noWarnings")}</p>}
    <p className="muted">{t("vehicleAdviceNote")}</p>
  </div>;
}
