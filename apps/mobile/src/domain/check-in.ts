import { atUtcPlus5 } from "./trip.ts";
import type { LonLat, TripInput } from "./trip.ts";

export interface CheckInRegistration {
  trip: TripInput;
  deadline: string;
  graceMin: number;
  testContact: string;
  pin: string;
  routeEdgeIds?: string[];
  /** false only when routeEdgeIds are the assessed route on real road data. */
  syntheticRoute?: boolean;
}

export interface CheckInProvider {
  getState(): Promise<CheckInState>;
  register(input: CheckInRegistration): Promise<CheckInState>;
  requestChange(deadline: string): Promise<CheckInState>;
  confirm(pin: string): Promise<CheckInState>;
  /** Ends monitoring after a safe arrival, before any alert. */
  arrived?(): Promise<CheckInState>;
}

export type CheckInPhase = "draft" | "pending" | "armed" | "alert" | "recovery" | "safe";

export interface ConfirmedPoint {
  position: LonLat;
  at: string;
  accuracyM: number | null;
}

/** Search priority of a road stretch (server ranking): 1 route ahead, 2 near the route, 3 the rest. */
export type ZonePriority = 1 | 2 | 3;

export interface SearchZone {
  /** Reachable road stretches (an estimate, never a position). */
  lines?: LonLat[][];
  /** The same stretches ranked for a search, when the server ranked them. */
  ranked?: { line: LonLat[]; priority: ZonePriority }[];
  rings?: LonLat[][];
  computedAt: string;
}

/** The zone exactly as the server sent it: road edge IDs and metre ranges, drawn with the phone's own graph. */
export interface ServerZone {
  intervals: { edge_id: string; from_m: number; to_m: number; priority?: ZonePriority }[];
  generatedAt: string;
  synthetic: boolean;
}

export interface CheckInState {
  phase: CheckInPhase;
  graceMin: number;
  pendingAt: string | null;
  confirmedAt: string | null;
  alertAt: string | null;
  point?: ConfirmedPoint;
  zone?: SearchZone;
  /** Set while the server holds an alert with a zone; the app turns it into `zone` lines. */
  serverZone?: ServerZone;
}

export const initialCheckIn: CheckInState = {
  phase: "draft", graceMin: 60, pendingAt: null, confirmedAt: null, alertAt: null,
};

export type SimulatorEvent =
  | { type: "register"; deadline: string; graceMin: number }
  | { type: "request-change"; deadline: string }
  | { type: "server-ack" }
  | { type: "alert" }
  | { type: "arrived" }
  | { type: "restore-contact" }
  | { type: "pin-verified" };

export function simulateCheckIn(state: CheckInState, event: SimulatorEvent): CheckInState {
  switch (event.type) {
    case "register":
      return state.phase === "draft" && validDeadline(event.deadline)
        && Number.isInteger(event.graceMin) && event.graceMin >= 45 && event.graceMin <= 60
        ? { ...state, phase: "pending", graceMin: event.graceMin, pendingAt: event.deadline } : state;
    case "request-change":
      return state.phase === "armed" && validDeadline(event.deadline)
        ? { ...state, pendingAt: event.deadline } : state;
    case "server-ack":
      if (!state.pendingAt || (state.phase !== "pending" && state.phase !== "armed")) return state;
      return {
        ...state, phase: "armed", confirmedAt: state.pendingAt, pendingAt: null,
        alertAt: atUtcPlus5(Date.parse(state.pendingAt) + state.graceMin * 60_000),
      };
    case "alert":
      return state.phase === "armed" && state.confirmedAt
        ? { ...state, phase: "alert", pendingAt: null } : state;
    case "arrived":
      return state.phase === "armed" ? { ...state, phase: "safe", pendingAt: null } : state;
    case "restore-contact":
      return state.phase === "alert" ? { ...state, phase: "recovery" } : state;
    case "pin-verified":
      return state.phase === "alert" || state.phase === "recovery" ? { ...state, phase: "safe" } : state;
  }
}

function validDeadline(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

export async function hashTestPin(pin: string, salt: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${pin}`));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
