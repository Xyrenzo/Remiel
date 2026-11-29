import { DEFAULT_FEATURES, type FeatureFlags } from '@remiel/contracts/features';
import { bmsspDistances } from './bmssp/index.ts';
import type { DistanceQuery } from './search.ts';
import { dijkstraBackend, type ShortestPathBackend } from './shortest.ts';

export interface BackendOptions {
  /** Defaults to the bundled implementation; `null` marks it unavailable. */
  readonly bmssp?: Pick<ShortestPathBackend, 'distances'> | null;
  readonly log?: (message: string) => void;
}

/** Select a backend for experimental callers. Competition queries always call Dijkstra directly. */
export function createShortestPathBackend(
  features: Pick<FeatureFlags, 'routing.backend'> = DEFAULT_FEATURES,
  { bmssp = { distances: bmsspDistances }, log = console.warn }: BackendOptions = {},
): ShortestPathBackend {
  if (features['routing.backend'] !== 'bmssp') return dijkstraBackend;
  if (!bmssp) {
    log('BMSSP backend unavailable; using Dijkstra');
    return dijkstraBackend;
  }
  return {
    name: 'bmssp',
    distances(query: DistanceQuery): Float64Array {
      const baseline = dijkstraBackend.distances(query);
      try {
        const experimental = bmssp.distances(query);
        if (experimental.length === baseline.length &&
            baseline.every((distance, index) => distance === experimental[index])) {
          return experimental;
        }
        log('BMSSP distance mismatch; using Dijkstra');
      } catch (error) {
        log(`BMSSP backend failed; using Dijkstra (${String(error)})`);
      }
      return baseline;
    },
  };
}
