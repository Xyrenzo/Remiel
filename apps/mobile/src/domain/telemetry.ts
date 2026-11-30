import { emptyNetworkHistory, normalizeNetworkSample, planNetworkSync, updateNetworkHistory } from "@remiel/predict/network";
import type { NetworkSample, SyncPlan } from "@remiel/contracts/predict";

export type { NetworkSample };

export interface VehicleReading {
  fuelPercent: number | null;
  fullRangeKm: number | null;
  coolantC: number | null;
}

const replayStart = Date.parse("2026-11-28T13:45:00+05:00");

function replaySample(seconds: number, rsrp: number | null, rsrq: number | null, sinr: number | null): NetworkSample {
  return {
    t: replayStart + seconds * 1_000, rat: rsrp === null ? null : "LTE", rsrp, rsrq, sinr,
    rssi: null, level: null, validated: rsrp !== null, transport: rsrp === null ? "none" : "cellular",
  };
}

/** Synthetic drive away from a cell. Labelled as replay on screen. */
export const networkReplay: NetworkSample[] = [
  replaySample(0, -87, -9, 18),
  replaySample(20, -96, -11, 13),
  replaySample(40, -104, -13, 8),
  replaySample(60, -112, -16, 3),
  replaySample(80, -118, -18, 0),
  replaySample(100, null, null, null),
];

/** EWMA history and sync plan come from @remiel/predict; samples closer than 5 s are ignored there. */
export function signalSummary(samples: readonly NetworkSample[], failures = 0) {
  let history = emptyNetworkHistory();
  let change: number | null = null;
  let latest: NetworkSample | undefined;
  for (const raw of samples) {
    latest = normalizeNetworkSample(raw);
    const next = updateNetworkHistory(history, latest, latest.t);
    if (next !== history) {
      change = history.rsrp_x10 === null || next.rsrp_x10 === null ? null : (next.rsrp_x10 - history.rsrp_x10) / 10;
      history = next;
    }
  }
  // Without a signal value or a validation result there is nothing to plan from.
  const unknown = !latest || (latest.rsrp === null && latest.validated === null && latest.transport !== "none");
  const plan: SyncPlan | null = !latest || unknown ? null
    : planNetworkSync(latest, history, failures, null, latest.t);
  const trend = change === null || latest?.rsrp == null ? null
    : change < -2 ? "falling" as const : change > 2 ? "rising" as const : "stable" as const;
  return {
    latest,
    trend,
    plan,
    ewma: latest?.rsrp == null || history.rsrp_x10 === null ? null : history.rsrp_x10 / 10,
  };
}
