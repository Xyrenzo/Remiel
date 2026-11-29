// GRAPH's implementation of CORE's `RouterPort` (model/router.ts).
import { roadPathGraph } from '../graph/road.ts';
import type { RouterPort } from '../model/router.ts';
import { lexShortest } from './shortest.ts';

/** Competition router over a parsed graph. Returned edge indices refer to `road.edges`. */
export const graphRouter: RouterPort = {
  name: 'graph-csr-lexdijkstra',
  lexShortest(road, from, to) {
    for (const node of [from, to]) {
      if (!road.nodes.has(node)) return { ok: false, reason: 'unknown_node', node };
    }
    const result = lexShortest(roadPathGraph(road), from, to);
    return result === null
      ? { ok: false, reason: 'unreachable' }
      : { ok: true, edges: result.edgeIndices, length_nkm: result.lengthNkm };
  },
};
