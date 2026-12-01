// Traveller side of the PSP *simulator* (contracts/psp.ts). No real emergency service is contacted.
import type {
  PspErrorResponse, PspExtendRequest, PspPolicy, PspRegisterAck, PspRegisterRequest, PspSafeRequest, PspTripStatus,
  PspTripView,
} from "@remiel/contracts/psp";
import { initialCheckIn } from "./check-in.ts";
import type { CheckInPhase, CheckInRegistration, CheckInState } from "./check-in.ts";
import { atUtcPlus5, readNodes } from "./trip.ts";

export interface SimulatorRequest {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: object;
}
export type SimulatorTransport = (request: SimulatorRequest) => Promise<{ status: number; body: unknown }>;

/** The simulator and the on-device agent accept at most this many plan edges. */
export const MAX_PLAN_EDGES = 4_000;

/**
 * The last fix the server confirmed and its search zone, from GET /trips/:id. The fix is what the phone sent;
 * the zone is the server's estimate. Both exist only while the server holds an alert with a zone.
 */
export function serverEvidence(view: Partial<PspTripView> | undefined): Pick<CheckInState, "point" | "serverZone"> {
  const out: Pick<CheckInState, "point" | "serverZone"> = {};
  const fix = view?.last_confirmed_fix;
  if (fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lon)) {
    out.point = { position: [fix.lon, fix.lat], at: atUtcPlus5(fix.received_at_ms), accuracyM: fix.accuracy_m ?? null };
  }
  const zone = view?.predicted_zone;
  if (zone?.intervals.length) {
    out.serverZone = {
      intervals: zone.intervals.map(({ edge_id, from_m, to_m, priority }) => ({ edge_id, from_m, to_m, ...(priority ? { priority } : {}) })),
      generatedAt: atUtcPlus5(zone.generated_at_ms), synthetic: zone.synthetic,
    };
  }
  return out;
}

export class PspRefusal extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** The simulator is local by design: loopback, emulator host, private LAN and private VPN (100.64/10) addresses only. */
export function simulatorOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const host = url.hostname;
  const local = host === "localhost" || /^127\.\d+\.\d+\.\d+$/.test(host) || /^10\.\d+\.\d+\.\d+$/.test(host)
    || /^192\.168\.\d+\.\d+$/.test(host) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host)
    // Carrier-grade NAT / private VPN range (e.g. a laptop or own server reached over Tailscale).
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(host);
  return local && (url.protocol === "http:" || url.protocol === "https:") ? url.origin : null;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function pinHash(tripId: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`remiel-psp-pin-v1:${tripId}:${pin}`);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}

interface Session {
  tripId: string;
  token?: string;
  status?: PspTripStatus;
  /** Exact payloads are kept until the server ACKs them, so a retry is idempotent. */
  registration?: PspRegisterRequest;
  extension?: PspExtendRequest;
  requestedAtMs?: number;
}

export interface SimulatorOptions {
  origin: string;
  transport: SimulatorTransport;
  now?: () => number;
  randomUuid?: () => string;
}

const phases: Record<PspTripStatus["state"], CheckInPhase> = {
  ARMED: "armed", TRACKING: "armed", OVERDUE: "armed", ALERT_ACTIVE: "alert",
  RECOVERY_PENDING: "recovery", SAFE_CONFIRMED: "safe", COMPLETED: "safe", CANCELLED: "draft",
};

/** Consent follows the simulator's published policy; a new nonce and PIN hash are made per trip. */
export async function newRegistration(
  origin: string, transport: SimulatorTransport, input: CheckInRegistration, nowMs: number,
  randomUuid: () => string = () => crypto.randomUUID(),
): Promise<{ request: PspRegisterRequest; requestedAtMs: number }> {
  const response = await transport({ method: "GET", url: `${origin}/policy`, headers: { accept: "application/json" } });
  if (response.status !== 200) throw new Error(`PSP simulator HTTP ${response.status}`);
  const policy = response.body as PspPolicy;
  const requestedAtMs = Date.parse(input.deadline);
  const etaOffset = Math.round((requestedAtMs - nowMs) / 1_000);
  if (!(etaOffset > 0)) throw new PspRefusal("deadline_in_past");
  const tripId = randomUuid();
  const alias = input.testContact.toLowerCase().replace(/[^a-z0-9_-]/g, "").replace(/^[^a-z]+/, "").slice(0, 32);
  return {
    requestedAtMs,
    request: {
      trip_id: tripId,
      registration_nonce: hex(crypto.getRandomValues(new Uint8Array(32))),
      // A plan is declared real only for assessed edges of real road data; the practice route is
      // fictional, and node IDs sent in place of edges never count as a real route.
      plan: {
        synthetic: !(input.syntheticRoute === false && input.routeEdgeIds?.length),
        edge_ids: input.routeEdgeIds?.length ? input.routeEdgeIds.slice(0, MAX_PLAN_EDGES)
          : input.trip.days.flatMap(day => readNodes(day.nodes)).slice(0, 100),
      },
      eta_offset_s: etaOffset,
      grace_s: input.graceMin * 60,
      pin_hash: await pinHash(tripId, input.pin),
      contacts: [`test:${alias || "contact"}`],
      consent: {
        accepted: true, policy_version: policy.policy_version,
        completed_retention_s: policy.completed_retention_s, alert_retention_s: policy.alert_retention_s,
      },
    },
  };
}

export function createSimulatorCheckIn(options: SimulatorOptions) {
  const now = options.now ?? Date.now;
  const randomUuid = options.randomUuid ?? (() => crypto.randomUUID());
  let session: Session | null = null;

  function view(): CheckInState {
    if (!session) return initialCheckIn;
    const { status, registration, extension, requestedAtMs } = session;
    const pendingAt = (registration || extension) && requestedAtMs !== undefined ? atUtcPlus5(requestedAtMs) : null;
    if (!status) {
      return { ...initialCheckIn, phase: "pending", graceMin: (registration?.grace_s ?? 3_600) / 60, pendingAt };
    }
    const phase = phases[status.state];
    return {
      phase, graceMin: status.grace_s / 60, pendingAt,
      confirmedAt: atUtcPlus5(status.check_in_at_ms), alertAt: atUtcPlus5(status.alert_at_ms),
      ...(phase === "alert" || phase === "recovery" ? serverEvidence(status as Partial<PspTripView>) : {}),
    };
  }

  async function call<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body) headers["content-type"] = "application/json";
    if (session?.token) headers.authorization = `Bearer ${session.token}`;
    const response = await options.transport({ method, url: options.origin + path, headers, ...(body && { body }) });
    if (response.status >= 200 && response.status < 300) return response.body as T;
    const error = (response.body as Partial<PspErrorResponse> | null)?.error;
    // A server-side failure is ambiguous: the request stays pending and is retried.
    if (response.status >= 500 || !error) throw new Error(`PSP simulator HTTP ${response.status}`);
    if (error.trip && session?.status) session.status = error.trip;
    throw new PspRefusal(error.code);
  }

  /** Sends whatever is still unacknowledged. A network failure leaves it pending; a refusal drops it. */
  async function flush(): Promise<void> {
    const current = session;
    if (!current) return;
    try {
      if (current.registration) {
        const { token, ack: _ack, ...status } = await call<PspRegisterAck>("POST", "/trips", current.registration);
        current.token = token;
        current.status = status;
        delete current.registration;
      } else if (current.extension) {
        current.status = await call<PspTripStatus>("POST", `/trips/${current.tripId}/extend`, current.extension);
        delete current.extension;
      }
    } catch (error) {
      if (!(error instanceof PspRefusal)) return;
      if (current.registration) session = null;
      else delete current.extension;
      throw error;
    }
  }

  return {
    async getState(): Promise<CheckInState> {
      if (session?.registration || session?.extension) await flush();
      else if (session?.token) {
        try {
          session.status = await call<PspTripStatus>("GET", `/trips/${session.tripId}`);
        } catch (error) {
          if (error instanceof PspRefusal) throw error;
          // Offline: keep showing the last acknowledged state.
        }
      }
      return view();
    },

    async register(input: CheckInRegistration): Promise<CheckInState> {
      if (session?.status && !["safe", "draft"].includes(view().phase)) throw new PspRefusal("invalid_state");
      const { request, requestedAtMs } = await newRegistration(options.origin, options.transport, input, now(), randomUuid);
      session = { tripId: request.trip_id, requestedAtMs, registration: request };
      await flush();
      return view();
    },

    async requestChange(deadline: string): Promise<CheckInState> {
      const status = session?.status;
      if (!session || !status || session.extension) throw new PspRefusal("invalid_state");
      const requestedAtMs = Date.parse(deadline);
      session.requestedAtMs = requestedAtMs;
      session.extension = {
        request_id: randomUuid(),
        eta_offset_s: Math.round((requestedAtMs - status.registered_at_ms) / 1_000),
        expected_revision: status.deadline_revision,
      };
      await flush();
      return view();
    },

    async confirm(pin: string): Promise<CheckInState> {
      if (!session?.token) throw new PspRefusal("invalid_state");
      const request: PspSafeRequest = { request_id: randomUuid(), pin };
      session.status = await call<PspTripStatus>("POST", `/trips/${session.tripId}/safe`, request);
      delete session.extension;
      return view();
    },

    async arrived(): Promise<CheckInState> {
      if (!session?.token) throw new PspRefusal("invalid_state");
      session.status = await call<PspTripStatus>("POST", `/trips/${session.tripId}/arrived`, { request_id: randomUuid() });
      delete session.extension;
      return view();
    },
  };
}
