import type { AgentNetworkHistory } from '@remiel/contracts/psp-agent';
import type { CheckpointReason, NetworkSample, RouteCoverageEdge, SyncPlan } from '@remiel/contracts/predict';

/** Along-route distance to a sourced dead zone. Unknown coverage yields no trigger. */
export function distanceToNoCoverageM(route: readonly RouteCoverageEdge[], routeProgressM: number): number | null {
  if (!Number.isFinite(routeProgressM) || routeProgressM < 0) return null;
  let startM = 0;
  for (const edge of route) {
    if (!Number.isFinite(edge.length_m) || edge.length_m < 0) return null;
    const endM = startM + edge.length_m;
    const coverage = edge.no_coverage;
    if (routeProgressM < endM && coverage?.value === true && coverage.status !== 'unknown' && coverage.source?.trim()) {
      return Math.max(0, startM - routeProgressM);
    }
    startM = endM;
  }
  return null;
}

const WINDOW_MS = 120_000;
const MIN_SAMPLE_MS = 5_000;

export function emptyNetworkHistory(): AgentNetworkHistory {
  return { rsrp_x10: null, rsrq_x10: null, sinr_x10: null, rsrp_points: [], sampled_at_mono_ms: null };
}

function ewma(previous: number | null, sample: number): number {
  return previous === null ? sample : Math.round((7 * previous + 3 * sample) / 10);
}

function metric(value: number | null, min: number, max: number): number | null {
  return value !== null && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

export function normalizeNetworkSample(sample: NetworkSample): NetworkSample {
  return {
    ...sample,
    rsrp: metric(sample.rsrp, -160, -20),
    rsrq: metric(sample.rsrq, -45, 5),
    sinr: metric(sample.sinr, -35, 50),
    rssi: metric(sample.rssi, -160, 0),
    level: metric(sample.level, 0, 4),
  };
}

export function updateNetworkHistory(
  history: AgentNetworkHistory,
  sample: NetworkSample,
  monoMs: number,
): AgentNetworkHistory {
  const previousAt = history.sampled_at_mono_ms;
  if (previousAt !== null && monoMs - previousAt < MIN_SAMPLE_MS) return history;
  const rsrp = sample.rsrp === null ? null : Math.round(sample.rsrp * 10);
  const rsrq = sample.rsrq === null ? null : Math.round(sample.rsrq * 10);
  const sinr = sample.sinr === null ? null : Math.round(sample.sinr * 10);
  const points = history.rsrp_points.filter(([t]) => monoMs - t <= WINDOW_MS);
  if (rsrp !== null) points.push([monoMs, rsrp]);
  const stale = previousAt !== null && monoMs - previousAt > WINDOW_MS;
  return {
    rsrp_x10: rsrp === null ? null : ewma(stale ? null : history.rsrp_x10, rsrp),
    rsrq_x10: rsrq === null ? null : ewma(stale ? null : history.rsrq_x10, rsrq),
    sinr_x10: sinr === null ? null : ewma(stale ? null : history.sinr_x10, sinr),
    rsrp_points: points,
    sampled_at_mono_ms: monoMs,
  };
}

function fallingRsrp(history: AgentNetworkHistory, monoMs: number): boolean {
  const points = history.rsrp_points.filter(([t]) => monoMs - t <= WINDOW_MS);
  if (points.length < 3) return false;
  const base = points[0]![0];
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const [t, y] of points) {
    const x = t - base;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const n = points.length;
  const denominator = n * sxx - sx * sx;
  return denominator > 0 && 10_000 * (n * sxy - sx * sy) < -15 * denominator;
}

export function planNetworkSync(
  sample: NetworkSample | null,
  history: AgentNetworkHistory,
  failures: number,
  coverageDistanceM: number | null,
  monoMs: number,
  syncFailures = failures,
): SyncPlan {
  const reasons: CheckpointReason[] = [];
  if (coverageDistanceM !== null && coverageDistanceM <= 2_000) reasons.push('coverage');
  const recent = history.sampled_at_mono_ms !== null && monoMs - history.sampled_at_mono_ms <= WINDOW_MS;
  if (recent && history.rsrp_x10 !== null && history.rsrp_x10 < -1_100) reasons.push('weak_signal');
  if (recent && sample?.rsrp != null && Math.round(sample.rsrp * 10) < -1_000 && fallingRsrp(history, monoMs)) {
    reasons.push('falling_signal');
  }
  if (syncFailures > 0) reasons.push('sync_failed');

  if (sample?.transport === 'none' || failures >= 3) {
    return { connectivity: 'OFFLINE', ping_period_ms: 60_000, sample_period_ms: 10_000, checkpoint_reasons: reasons };
  }
  if (reasons.length || sample?.validated === false) {
    return { connectivity: 'DEGRADED', ping_period_ms: 15_000, sample_period_ms: 5_000, checkpoint_reasons: reasons };
  }
  return { connectivity: 'ONLINE', ping_period_ms: 60_000, sample_period_ms: 10_000, checkpoint_reasons: reasons };
}
