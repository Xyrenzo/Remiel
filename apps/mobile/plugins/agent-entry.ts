// JSON string boundary between Kotlin (quickjs-kt) and the shared TypeScript PSP agent.
import type { AgentInput } from '../../../packages/contracts/src/psp-agent.ts';
import { agentStep, decodePspResponse, initialAgentState, preparePspRequest } from '../../../packages/predict/psp-agent/index.ts';

export function init(): string {
  return JSON.stringify(initialAgentState());
}

export function step(state: string, input: string, now: string): string {
  return JSON.stringify(agentStep(JSON.parse(state), JSON.parse(input), JSON.parse(now)));
}

export function prepare(effect: string, items: string): string {
  return JSON.stringify(preparePspRequest(JSON.parse(effect), JSON.parse(items)));
}

export function decode(effect: string, prepared: string, response: string): string {
  return JSON.stringify(decodePspResponse(JSON.parse(effect), JSON.parse(prepared), JSON.parse(response)));
}

export function parity(): string {
  const plan = {
    trip_id: '11111111-2222-4333-8444-555555555555', registration_nonce: 'a'.repeat(64),
    route_edge_ids: ['fixture:edge'], synthetic: true,
    eta: { method: 'deterministic', expected_s: 3600, conservative_s: 5400, deadline_s: 5400, grace_s: 3600 },
    consent: { accepted: true, policy_version: 'psp-simulator-v1', completed_retention_s: 604800, alert_retention_s: 2592000 },
    contacts: ['test:friend'], pin_hash: 'b'.repeat(64),
  } as const;
  const t = 1_700_000_000_000;
  const inputs: AgentInput[] = [
    { kind: 'user', cmd: { kind: 'activate', plan } },
    { kind: 'gnss', fix: { kind: 'observed', t, mono_ms: 1000, lat: 43.6, lon: 51.2, acc_m: 10, speed_mps: null, bearing: null, provider: 'fixture' } },
    { kind: 'net', s: { t, transport: 'cellular', validated: true, rat: 'lte', rsrp: -117, rsrq: -15, sinr: 1, rssi: null, level: 1 } },
    { kind: 'battery', pct: 85 },
    { kind: 'tick' },
    { kind: 'restored' },
  ];
  let state = initialAgentState();
  const effects = [];
  for (const [i, input] of inputs.entries()) {
    const next = agentStep(state, input, { wall_ms: t + i * 40_000, mono_ms: i * 40_000 });
    state = next.state;
    effects.push(next.effects);
  }
  return JSON.stringify({ state, effects });
}
