/**
 * One-command-at-a-time ELM327 session over an abstract transport.
 *
 * - Every command passes `assertAllowed()` BEFORE it is queued and again right
 *   before the bytes are written. A forbidden command never reaches the transport.
 * - Reads until the ">" prompt, then the next command may go out. Sending while
 *   the adapter is busy would interrupt it ("STOPPED"), so there is no pipelining.
 * - After a timeout the next command first drains late bytes, so a slow reply is
 *   not mistaken for the answer to the next command.
 */

import { assertAllowed, type AllowedCommand } from "./allowlist.ts";
import { parseResponse, type ParsedResponse } from "./response.ts";
import { systemClock, type Clock, type ObdTransport } from "./transport.ts";

export interface Exchange {
  seq: number;
  /** Canonical command as sent (upper-case, no spaces). */
  cmd: string;
  command: AllowedCommand;
  /** Everything received for this command, prompt included when it arrived. */
  raw: string;
  /** Monotonic ms when the command was written. */
  startedAt: number;
  durationMs: number;
  timedOut: boolean;
  response: ParsedResponse;
}

export interface SessionOptions {
  defaultTimeoutMs?: number;
  /** Quiet time to discard late bytes after a timeout. */
  drainMs?: number;
  clock?: Clock;
  onExchange?: (ex: Exchange) => void;
}

interface Pending {
  resolve: (raw: string, timedOut: boolean) => void;
}

const encoder = new TextEncoder();

export class Elm327Session {
  readonly #transport: ObdTransport;
  readonly #opts: Required<Omit<SessionOptions, "onExchange">> & Pick<SessionOptions, "onExchange">;
  #buffer = "";
  #pending: Pending | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #seq = 0;
  #dirty = false;
  #closed = false;
  readonly #unsubscribe: () => void;

  constructor(transport: ObdTransport, opts: SessionOptions = {}) {
    this.#transport = transport;
    this.#opts = {
      defaultTimeoutMs: opts.defaultTimeoutMs ?? 2000,
      drainMs: opts.drainMs ?? 300,
      clock: opts.clock ?? systemClock,
      onExchange: opts.onExchange,
    };
    this.#unsubscribe = transport.onData((bytes) => this.#onBytes(bytes));
  }

  /**
   * Run one allow-listed command. Rejects with ForbiddenObdCommandError
   * (without touching the transport) if the command is not allowed.
   */
  execute(cmd: string, opts: { timeoutMs?: number } = {}): Promise<Exchange> {
    let command: AllowedCommand;
    try {
      command = assertAllowed(cmd);
    } catch (e) {
      return Promise.reject(e);
    }
    if (this.#closed) return Promise.reject(new Error("session closed"));
    const run = () => this.#run(command, opts.timeoutMs ?? this.#opts.defaultTimeoutMs);
    const p = this.#queue.then(run, run);
    this.#queue = p.catch(() => undefined);
    return p;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#unsubscribe();
    this.#pending?.resolve(this.#buffer, true);
    await this.#transport.close();
  }

  /** Stop listening without closing the transport (used for baud probing). */
  async detach(): Promise<void> {
    await this.#queue.catch(() => undefined);
    this.#closed = true;
    this.#unsubscribe();
  }

  get closed(): boolean {
    return this.#closed;
  }

  async #run(command: AllowedCommand, timeoutMs: number): Promise<Exchange> {
    if (this.#closed) throw new Error("session closed");
    if (this.#dirty) {
      await sleep(this.#opts.drainMs);
      this.#dirty = false;
    }
    this.#buffer = "";

    const startedAt = this.#opts.clock.now();
    const done = new Promise<{ raw: string; timedOut: boolean }>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      this.#pending = {
        resolve: (raw, timedOut) => {
          if (timer) clearTimeout(timer);
          this.#pending = null;
          resolve({ raw, timedOut });
        },
      };
      timer = setTimeout(() => this.#pending?.resolve(this.#buffer, true), timeoutMs);
    });

    await this.#writeLine(command.text);
    const { raw, timedOut } = await done;
    if (timedOut) this.#dirty = true;
    this.#buffer = "";

    const ex: Exchange = {
      seq: ++this.#seq,
      cmd: command.text,
      command,
      raw,
      startedAt,
      durationMs: Math.round(this.#opts.clock.now() - startedAt),
      timedOut,
      response: timedOut ? { ...parseResponse(raw, command.text), status: "timeout" } : parseResponse(raw, command.text),
    };
    this.#opts.onExchange?.(ex);
    return ex;
  }

  /** The single write path. Re-validates (defence in depth) and appends CR. */
  async #writeLine(text: string): Promise<void> {
    const checked = assertAllowed(text);
    await this.#transport.write(encoder.encode(checked.text + "\r"));
  }

  #onBytes(bytes: Uint8Array): void {
    let s = "";
    for (const b of bytes) if (b !== 0) s += String.fromCharCode(b);
    if (!this.#pending) return; // stray bytes between commands are discarded
    this.#buffer += s;
    const at = this.#buffer.indexOf(">");
    if (at >= 0) this.#pending.resolve(this.#buffer.slice(0, at + 1), false);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
