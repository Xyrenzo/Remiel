/** Minimal native byte operations surfaced to the ELM327 session. */
import type { MobileObdConnection, MobileObdPlugin } from "../../../contracts/src/mobile-bridge.ts";
import type { ObdTransport } from "../elm327/transport.ts";

export async function openMobileObdTransport(
  plugin: MobileObdPlugin,
  connection: MobileObdConnection,
): Promise<ObdTransport> {
  await plugin.open(connection);
  let timedOut = false;
  return {
    async write(options) {
      // The native bridge closes its socket on a read timeout.
      if (timedOut) throw new Error("OBD connection closed after a read timeout");
      await plugin.write(options);
    },
    async readUntil(options) {
      try {
        return await plugin.readUntil(options);
      } catch (error) {
        if (typeof error === "object" && error !== null && "message" in error &&
            error.message === "OBD read timed out") {
          timedOut = true;
          return null;
        }
        throw error;
      }
    },
    close: () => plugin.close(),
    description: connection.kind,
  };
}
