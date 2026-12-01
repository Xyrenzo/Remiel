// Check-in through the native TripAgent service (APK). The shared PREDICT PSP agent owns the outbox,
// retries and deadlines; the screen only sends user commands and displays the acknowledged state.
import type { MobileBridgePlugins, MobileTripStart } from "@remiel/contracts/mobile-bridge";
import type { AgentState, AgentTripPlan, AgentUserCommand, TripState } from "@remiel/contracts/psp-agent";
import { initialCheckIn } from "./check-in.ts";
import type { CheckInPhase, CheckInProvider, CheckInState } from "./check-in.ts";
import { newRegistration, PspRefusal, serverEvidence } from "./psp-provider.ts";
import type { SimulatorTransport } from "./psp-provider.ts";
import { atUtcPlus5 } from "./trip.ts";

export type TripAgentPort = Pick<MobileBridgePlugins["TripAgent"], "start" | "stop" | "command" | "getState">;

const phases: Record<TripState, CheckInPhase> = {
  DRAFT: "draft", REGISTRATION_PENDING: "pending", ARMED: "armed", TRACKING: "armed", OVERDUE: "armed",
  ALERT_ACTIVE: "alert", RECOVERY_PENDING: "recovery", SAFE_CONFIRMED: "safe", COMPLETED: "safe", CANCELLED: "draft",
};

/** `requestedAtMs` is the traveller's last requested time; the agent itself keeps only the queued command. */
export function agentView(state: AgentState | null, requestedAtMs: number | null): CheckInState {
  if (!state || !state.trip_id) return initialCheckIn;
  const acked = state.last_acked_plan;
  const waiting = !acked || state.pending_control?.kind === "extend";
  return {
    phase: phases[state.trip],
    graceMin: (acked?.grace_s ?? state.requested_plan?.grace_s ?? 3_600) / 60,
    pendingAt: waiting && requestedAtMs !== null ? atUtcPlus5(requestedAtMs) : null,
    confirmedAt: acked ? atUtcPlus5(acked.deadline.conservative_at_server_ms) : null,
    alertAt: acked ? atUtcPlus5(acked.deadline.alert_at_server_ms) : null,
  };
}

export interface AgentCheckInOptions {
  agent: TripAgentPort;
  origin: string;
  transport: SimulatorTransport;
  /** Foreground location permission, required before the service may start. */
  prepare?: () => Promise<void>;
  /** Keeps the requested time across a WebView reload. */
  memory?: { read(): number | null; write(value: number): void };
  /** `webview` is the ADR-012 A(iv) fallback; read at each registration. */
  runtime?: () => "quickjs" | "webview";
  /** App language for the service's notifications, read at each registration. */
  language?: () => string;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export function createAgentCheckIn(options: AgentCheckInOptions): CheckInProvider {
  const now = options.now ?? Date.now;
  const wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let requestedAtMs: number | null = options.memory?.read() ?? null;
  const remember = (value: number) => {
    requestedAtMs = value;
    options.memory?.write(value);
  };

  /** Kept after the service has ended a completed trip: its snapshot no longer holds one. */
  let completed: CheckInState | null = null;
  /** The server's fix and zone during an alert, fetched at most once a minute (the zone changes every 5 min). */
  let evidence: { tripId: string; at: number; value: Pick<CheckInState, "point" | "serverZone"> } | null = null;
  const EVIDENCE_EVERY_MS = 60_000;

  async function withEvidence(state: AgentState | null, view: CheckInState): Promise<CheckInState> {
    if ((view.phase !== "alert" && view.phase !== "recovery") || !state?.trip_id || !state.token) return view;
    if (!evidence || evidence.tripId !== state.trip_id || now() - evidence.at >= EVIDENCE_EVERY_MS) {
      try {
        const response = await options.transport({
          method: "GET", url: `${options.origin}/trips/${state.trip_id}`,
          headers: { accept: "application/json", authorization: `Bearer ${state.token}` },
        });
        if (response.status === 200) {
          evidence = { tripId: state.trip_id, at: now(), value: serverEvidence(response.body as never) };
        }
      } catch {
        // Offline: keep the last evidence; the alert itself is the agent's, not this view's.
      }
    }
    return evidence?.tripId === state.trip_id ? { ...view, ...evidence.value } : view;
  }

  async function read(): Promise<{ state: AgentState | null; view: CheckInState }> {
    const snapshot = await options.agent.getState();
    const state = snapshot.state as unknown as AgentState | null;
    return { state, view: agentView(state, requestedAtMs) };
  }

  const send = (command: AgentUserCommand) => options.agent.command(command as never);

  /** Waits briefly for the server's answer; without one the command stays queued in the agent. */
  async function settle(done: (state: AgentState | null, view: CheckInState) => boolean) {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const current = await read();
      if (done(current.state, current.view)) return current;
      await wait(500);
    }
    return read();
  }

  /** A control the server answered without reaching the wanted state was refused. */
  async function control(command: AgentUserCommand, wanted: CheckInPhase): Promise<CheckInState> {
    // The agent accepts a safety PIN only once the server has seen the traveller again.
    if (command.kind === "safe_confirm" && (await read()).state?.trip === "ALERT_ACTIVE") {
      throw new PspRefusal("recovery_required");
    }
    const before = (await read()).view;
    await send(command);
    const result = await settle(state => !state?.pending_control);
    // The service ends the trip by itself only after the server completed or cancelled it, and neither
    // command can cancel. So no trip right after an accepted command means the arrival was confirmed,
    // even when the service stopped before the first status check.
    const finished = !result.state?.trip_id;
    if (!finished && !result.state?.pending_control && result.view.phase !== wanted) {
      throw new PspRefusal(command.kind === "safe_confirm" ? "invalid_pin" : "invalid_state");
    }
    if (finished || result.view.phase === "safe") {
      completed = { ...(finished ? before : result.view), phase: "safe", pendingAt: null };
      await options.agent.stop();
      return completed;
    }
    return result.view;
  }

  return {
    async getState() {
      const current = await read();
      if (!current.state?.trip_id && completed) return completed;
      return withEvidence(current.state, current.view);
    },

    async register(input) {
      const registration = await newRegistration(options.origin, options.transport, input, now());
      await options.prepare?.();
      completed = null;
      remember(Date.parse(input.deadline));
      const { request } = registration;
      const offset = request.eta_offset_s;
      const plan: AgentTripPlan = {
        trip_id: request.trip_id,
        registration_nonce: request.registration_nonce,
        route_edge_ids: request.plan.edge_ids,
        synthetic: request.plan.synthetic,
        // The traveller chose the check-in time; no model estimate replaces it.
        eta: { method: "deterministic", expected_s: offset, conservative_s: offset, deadline_s: offset, grace_s: request.grace_s! },
        consent: request.consent,
        contacts: request.contacts,
        pin_hash: request.pin_hash,
      };
      // The plugin stores all start options; the native notifications read the language from there.
      const lang = options.language?.();
      const start: MobileTripStart = {
        tripId: request.trip_id, plan: plan as never, config: { grace_s: request.grace_s! },
        sync: { endpoint: options.origin }, runtime: options.runtime?.() ?? "quickjs",
        ...(lang === "kk" || lang === "ru" || lang === "en" ? { language: lang } : {}),
      };
      await options.agent.start(start);
      return (await settle((state, view) => state?.trip_id === request.trip_id && view.phase !== "pending")).view;
    },

    async requestChange(deadline) {
      const { state } = await read();
      const acked = state?.last_acked_plan;
      if (!acked || state.pending_control) throw new PspRefusal("invalid_state");
      const offset = Math.round((Date.parse(deadline) - acked.deadline.registered_at_server_ms) / 1_000);
      remember(Date.parse(deadline));
      await send({ kind: "extend", eta_offset_s: offset });
      const queued = (await read()).state;
      if (!queued?.pending_control && queued?.last_acked_plan?.deadline.revision === acked.deadline.revision) {
        throw new PspRefusal("invalid_state");
      }
      const result = await settle(next => !next?.pending_control);
      if (!result.state?.pending_control && result.state?.last_acked_plan?.deadline.revision === acked.deadline.revision) {
        throw new PspRefusal("invalid_state");
      }
      return result.view;
    },

    confirm: pin => control({ kind: "safe_confirm", pin }, "safe"),
    arrived: () => control({ kind: "arrived" }, "safe"),
  };
}
