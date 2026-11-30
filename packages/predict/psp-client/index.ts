import type {
  AgentClock, AgentEffect, AgentInput, AgentOutboxItem, AgentRequest, AgentResult, AgentState, AgentSyncResult,
} from '@remiel/contracts/psp-agent';
import { agentStep, initialAgentState } from '../psp-agent/index.ts';
import { decodePspResponse, preparePspRequest, type AgentHttpEffect, type PspHttpRequest, type PspHttpResponse } from './wire.ts';

export { decodePspResponse, preparePspRequest } from './wire.ts';
export type { PspHttpRequest, PspHttpResponse } from './wire.ts';

type Save = Extract<AgentEffect, { kind: 'state.save' }>;
export type PspOutboxMutation = Extract<AgentEffect, { kind: 'outbox.enqueue' | 'outbox.ack' }>;
export type PspHostEffect = Extract<AgentEffect, { kind: 'alarm.set' | 'notify' | 'sos.offline' | 'log' }>;
export type PspTransport = (request: PspHttpRequest) => Promise<PspHttpResponse>;

export interface PspJournal {
  load(): AgentState | null;
  commit(state: AgentState, save: Save, mutations: readonly PspOutboxMutation[]): void;
  read(tripId: string, request: AgentRequest): readonly AgentOutboxItem[];
}

export interface PspClientOptions {
  journal: PspJournal;
  now(): AgentClock;
  send: PspTransport;
  onEffect(effect: PspHostEffect): void;
  onError(error: unknown): void;
}

/** Reference effect interpreter. Android implements the same transaction and JSON boundary in its service. */
export class PspClient {
  #state: AgentState;
  #options: PspClientOptions;

  constructor(options: PspClientOptions) {
    this.#options = options;
    this.#state = options.journal.load() ?? initialAgentState();
  }

  get state(): AgentState { return this.#state; }

  restore(): AgentResult {
    return this.dispatch({ kind: 'restored' });
  }

  dispatch(input: AgentInput): AgentResult {
    const result = agentStep(this.#state, input, this.#options.now());
    const save = result.effects.find(effect => effect.kind === 'state.save');
    if (save) {
      const mutations = result.effects.filter(effect => effect.kind === 'outbox.enqueue' || effect.kind === 'outbox.ack');
      this.#options.journal.commit(result.state, save, mutations);
    }
    this.#state = result.state;
    for (const effect of result.effects) {
      if (effect.kind === 'http.send') {
        void this.#send(effect);
      } else if (effect.kind === 'notify' || effect.kind === 'alarm.set' || effect.kind === 'sos.offline' || effect.kind === 'log') {
        try { this.#options.onEffect(effect); }
        catch (error) { this.#options.onError(error); }
      }
    }
    return result;
  }

  async #send(effect: AgentHttpEffect): Promise<void> {
    const identity = { request_id: effect.request_id, trip_id: effect.trip_id };
    let result: AgentSyncResult;
    try {
      const prepared = preparePspRequest(effect, this.#options.journal.read(effect.trip_id, effect.request));
      try {
        result = decodePspResponse(effect, prepared, await this.#options.send(prepared.http));
      } catch {
        result = { ...identity, kind: 'failed', code: 'network_error', retryable: true };
      }
    } catch (error) {
      result = { ...identity, kind: 'failed', code: 'outbox_read_failed', retryable: true, server_reached: true };
      this.#options.onError(error);
    }
    // Defer even a synchronous local failure until the current effect batch has finished.
    try {
      await Promise.resolve();
      this.dispatch({ kind: 'sync_result', r: result });
    } catch (error) {
      this.#options.onError(error);
    }
  }
}

export function fetchPspTransport(endpoint: string, fetchRequest: typeof fetch = fetch): PspTransport {
  const base = new URL(endpoint);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new TypeError('Expected an HTTP(S) simulator URL without credentials, query or fragment');
  }
  const prefix = base.href.replace(/\/+$/, '');
  return async (request) => {
    const response = await fetchRequest(prefix + request.path, {
      method: request.method,
      headers: request.headers,
      redirect: 'error',
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
    let body: unknown;
    try { body = await response.json(); }
    catch { body = null; }
    return { status: response.status, body };
  };
}
