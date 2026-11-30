import type { AgentClock, AgentDeadline, AgentTripPlan } from '@remiel/contracts/psp-agent';
import type { LocationFix, NetworkSample } from '@remiel/contracts/predict';

export const epoch = 1_795_949_000_000;
export const tripId = '11111111-2222-4333-8444-555555555555';
export const token = 'a'.repeat(64);
export const plan: AgentTripPlan = {
  trip_id: tripId, registration_nonce: 'b'.repeat(64), pin_hash: 'c'.repeat(64),
  route_edge_ids: ['fixture:edge'], synthetic: true,
  eta: { method: 'deterministic', expected_s: 60, conservative_s: 120, grace_s: 3_600, deadline_s: 3_720 },
  contacts: ['test:friend', 'test:family'],
  consent: { accepted: true, policy_version: 'psp-simulator-v1', completed_retention_s: 604_800, alert_retention_s: 2_592_000 },
};

export const clock = (elapsed = 0, skew = 0): AgentClock => ({ wall_ms: epoch + elapsed + skew, mono_ms: elapsed });
export const deadline = (offset = 120, revision = 0): AgentDeadline => ({
  registered_at_server_ms: epoch, conservative_at_server_ms: epoch + offset * 1_000,
  alert_at_server_ms: epoch + (offset + 3_600) * 1_000, grace_s: 3_600, revision,
});
export const fix = (t = 1, changes: Partial<LocationFix> = {}): LocationFix => ({
  kind: 'observed', t: epoch + t, mono_ms: t, lat: 0, lon: 0, acc_m: 12, speed_mps: 0,
  bearing: null, provider: 'test', ...changes,
});
export const signal = (t = 0, changes: Partial<NetworkSample> = {}): NetworkSample => ({
  t: epoch + t, transport: 'cellular', validated: true, rat: 'lte', rsrp: -90,
  rsrq: -10, sinr: 5, rssi: null, level: 3, ...changes,
});
