import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateEta, type ObservedEtaDuration } from './index.ts';

test('surface speeds and planned stops yield deterministic ETA with a default 60-minute grace', () => {
  assert.deepEqual(estimateEta([
    { length_m: 60_000, surface: 'asphalt' }, { length_m: 15_000, surface: 'offroad' },
  ], { planned_stop_s: 600 }), {
    method: 'deterministic', expected_s: 7_800, conservative_s: 11_400, deadline_s: 15_000, grace_s: 3_600,
  });
  assert.equal(estimateEta([{ length_m: 100, surface: null }]), null);
  assert.equal(estimateEta([{ length_m: 100, surface: 'gravel' }], { grace_s: 2_699 }), null);
  assert.equal(estimateEta([{ length_m: 100, surface: 'asphalt', expected_kmh: 40, conservative_kmh: 60 }]), null);
  assert.equal(estimateEta([{ length_m: 16.667, surface: 'asphalt' }], { grace_s: 2_700 })?.expected_s, 2);
});

test('empirical quantiles require distinct real observations for the same route and stop profile', () => {
  // Controlled inputs exercise the quantile rule. No field observation is implied by the fixture.
  const observations: ObservedEtaDuration[] = Array.from({ length: 20 }, (_, index) => ({
    observation_id: `${index}`, route_key: 'reference:outbound:one-stop', source: 'test fixture',
    status: 'observed', duration_s: 1_000 + index * 100,
  }));
  const options = { route_key: 'reference:outbound:one-stop', observations };
  const route = [{ length_m: 5_000, surface: 'dirt' }] as const;
  assert.deepEqual(estimateEta(route, options), {
    method: 'observed_quantiles', expected_s: 1_900, conservative_s: 2_700,
    deadline_s: 6_300, grace_s: 3_600, observations: 20,
  });
  assert.equal(estimateEta(route, { ...options, route_key: 'other-direction' })?.method, 'deterministic');
  assert.equal(estimateEta(route, { ...options, observations: [...observations.slice(0, 19), observations[0]!] })?.method, 'deterministic');
  assert.equal(estimateEta(route, { ...options, observations: [...observations, { ...observations[0]!, duration_s: 30 }] })?.method, 'deterministic');
});
