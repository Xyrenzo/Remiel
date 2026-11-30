export function retryDelayMs(tripId: string, failures: number): number {
  // Stable jitter spreads retries across trips without bringing RNG into QuickJS.
  let hash = 0x811c9dc5;
  for (let i = 0; i < tripId.length; i++) {
    hash = Math.imul(hash ^ tripId.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ failures, 0x9e3779b1) >>> 0;
  const limit = Math.min(300_000, 10_000 * 2 ** Math.min(5, Math.max(0, failures - 1)));
  return Math.floor(limit / 2 + (hash / 0xffffffff) * limit / 2);
}
