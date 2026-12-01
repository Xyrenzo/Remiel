import type {
  PspLastConfirmedFix, PspPlan, PspPredictedZone, PspZoneUnavailable,
} from '@remiel/contracts/psp';
import { buildGraph } from '@remiel/core/graph';
import { graphReachability } from './graph-reachability.ts';

export type ReachabilityResult = Omit<PspPredictedZone, 'generated_at_ms' | 'elapsed_s' | 'status' | 'confidence'>;
export type Reachability = (fix: PspLastConfirmedFix, elapsedSeconds: number, plan: PspPlan) =>
  ReachabilityResult | 'fix_outside_graph' | 'graph_unavailable';

export interface FixClock {
  /** Smallest (server receipt - device clock) observed for the trip. */
  offset_ms: number | null;
  not_before_ms: number;
}

/**
 * Server-clock estimate of when the fix was taken. A fix replayed from the offline outbox is older
 * than its receipt, so a zone counted from receipt would be far too small. Using the smallest
 * observed delay cancels a constant device clock skew. The estimate is never later than receipt
 * and never earlier than registration.
 */
export function fixTakenAt(fix: PspLastConfirmedFix, clock?: FixClock): number {
  if (!clock || clock.offset_ms === null) return fix.received_at_ms;
  return Math.min(fix.received_at_ms, Math.max(clock.not_before_ms, fix.device_time_ms + clock.offset_ms));
}

export function predictZone(fix: PspLastConfirmedFix | null, plan: PspPlan | null, now: number, reachable?: Reachability,
  clock?: FixClock): {
  predicted_zone: PspPredictedZone | null;
  zone_unavailable: PspZoneUnavailable | null;
} {
  if (!plan) return { predicted_zone: null, zone_unavailable: 'retention_expired' };
  if (!fix) return { predicted_zone: null, zone_unavailable: 'no_confirmed_fix' };
  if (!reachable) return { predicted_zone: null, zone_unavailable: 'graph_unavailable' };
  const elapsed_s = Math.max(0, (now - fixTakenAt(fix, clock)) / 1000);
  try {
    const prediction = reachable(fix, elapsed_s, plan);
    if (typeof prediction === 'string') return { predicted_zone: null, zone_unavailable: prediction };
    return {
      predicted_zone: {
        ...prediction, generated_at_ms: now, elapsed_s, status: 'inferred', confidence: null,
      },
      zone_unavailable: null,
    };
  } catch {
    return { predicted_zone: null, zone_unavailable: 'reachability_failed' };
  }
}

// Test fixture: one fictional straight 5 km gravel edge running north from (0, 0), computed by the
// same GRAPH reachable() adapter as a loaded graph. main.ts never installs it.
const fixture = graphReachability(buildGraph([{
  id: 'fixture:edge', from: 'fixture:a', to: 'fixture:b', len: 5, surface: 'gravel',
  geometry: { type: 'LineString', coordinates: [[0, 0], [0, 0.045]] },
}]), { source: 'remiel:psp-test-fixture', synthetic: true });

export const syntheticReachability = Object.assign(((fix, elapsedSeconds, plan) =>
  plan.synthetic && plan.edge_ids.includes('fixture:edge') ? fixture(fix, elapsedSeconds, plan) : 'graph_unavailable') as Reachability,
{ map: fixture.map });
