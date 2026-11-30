// ADR-012 fallback A(iv): the foreground service owns sources, journal and HTTP; this WebView only
// computes agent steps with the same shared TypeScript agent that QuickJS runs. Idle unless a trip
// was started with `runtime: "webview"`. It stops when Android destroys the WebView (task swiped away).
import type { MobileBridgePlugins } from "@remiel/contracts/mobile-bridge";
import type { AgentInput, AgentClock, AgentState } from "@remiel/contracts/psp-agent";
import { agentStep } from "@remiel/predict/psp-agent";

export type WebviewAgentPort = Pick<MobileBridgePlugins["TripAgent"], "getPendingInput" | "applyStep" | "addListener">;

export interface WebviewAgent {
  /** Processes everything pending; safe to call at any time. */
  drain(): Promise<void>;
  stop(): Promise<void>;
}

const MAX_STEPS = 500;

export function startWebviewAgent(
  agent: WebviewAgentPort, options: { pollMs?: number; timeoutMs?: number; onError?: (error: unknown) => void } = {},
): WebviewAgent {
  let running: Promise<void> | undefined;
  let again = false;

  /** A call to a service that is being destroyed may never answer. */
  const bounded = <T>(call: Promise<T>) => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("TripAgent did not answer")), options.timeoutMs ?? 15_000);
    call.then(resolve, reject).finally(() => clearTimeout(timer));
  });

  async function consume() {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const { entry } = await bounded(agent.getPendingInput());
      if (!entry) return;
      const result = agentStep(
        entry.state as unknown as AgentState, entry.input as unknown as AgentInput, entry.now as AgentClock);
      await bounded(agent.applyStep({
        id: entry.id, state: result.state as never, effects: result.effects as never,
      }));
    }
  }

  function drain(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await consume();
        } while (again);
      } catch (error) {
        // The entry stays pending in the service; the next event or poll retries it.
        options.onError?.(error);
      } finally {
        running = undefined;
      }
    })();
    return running;
  }

  const listener = agent.addListener("agentInput", () => { void drain(); });
  const timer = setInterval(() => { void drain(); }, options.pollMs ?? 5_000);
  void drain();
  return {
    drain,
    async stop() {
      clearInterval(timer);
      await (await listener).remove();
    },
  };
}
