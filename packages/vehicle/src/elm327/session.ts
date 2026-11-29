/** Serializes each validated command and its complete prompt-delimited reply. */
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
  clock?: Clock;
  onExchange?: (ex: Exchange) => void;
}

export class Elm327Session {
  readonly #transport: ObdTransport;
  readonly #opts: Required<Omit<SessionOptions, "onExchange">> & Pick<SessionOptions, "onExchange">;
  #queue: Promise<unknown> = Promise.resolve();
  #seq = 0;
  #closed = false;

  constructor(transport: ObdTransport, opts: SessionOptions = {}) {
    this.#transport = transport;
    this.#opts = {
      defaultTimeoutMs: opts.defaultTimeoutMs ?? 2000,
      clock: opts.clock ?? systemClock,
      onExchange: opts.onExchange,
    };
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
    await this.#transport.close();
  }

  async #run(command: AllowedCommand, timeoutMs: number): Promise<Exchange> {
    if (this.#closed) throw new Error("session closed");
    const startedAt = this.#opts.clock.now();
    const checked = assertAllowed(command.text);
    await this.#transport.write({ ascii: checked.text + "\r" });
    const reply = await this.#transport.readUntil({ delimiter: ">", timeoutMs });
    const raw = reply?.ascii ?? "";
    const timedOut = reply === null;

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
}
