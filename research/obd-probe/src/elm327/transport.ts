/**
 * The only platform-specific part. Everything else in src/elm327 and
 * src/providers is pure TypeScript shared with the Android app.
 *
 * Implementations:
 *   laptop:  SerialPortTransport (Bluetooth Classic SPP COM port, USB)  -> src/transports/serialport.ts
 *   Android: SPP via @e-is/capacitor-bluetooth-serial, or BLE via @capacitor-community/bluetooth-le
 *            (write to the TX characteristic, notifications on RX; writes <= 20 bytes per chunk)
 *   Wi-Fi:   TCP socket to 192.168.0.10:35000 (typical, unverified)
 *   tests:   FakeElm327 (src/sim/fake-elm327.ts)
 *
 * A transport must NOT be written to by anything except Elm327Session, which
 * runs every command through the allow-list first.
 */
export interface ObdTransport {
  /** Write raw bytes. Resolves when handed to the OS/radio. */
  write(bytes: Uint8Array): Promise<void>;
  /** Register a receiver for raw bytes. Returns an unsubscribe function. */
  onData(cb: (bytes: Uint8Array) => void): () => void;
  close(): Promise<void>;
  /** Human-readable, e.g. "COM5 @ 38400" or "fake-elm327". */
  readonly description?: string;
}

export interface Clock {
  /** Monotonic milliseconds. */
  now(): number;
}

export const systemClock: Clock = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
};
