export type { ObdTransport } from "../../../contracts/src/vehicle.ts";

export interface Clock {
  /** Monotonic milliseconds. */
  now(): number;
}

export const systemClock: Clock = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
};
