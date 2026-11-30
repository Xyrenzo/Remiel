// Default competition router for the builder: GRAPH's `routing.graphRouter` (S2, ADR-003; CSR cached per RoadGraph,
// differential-tested against `fallbackRouter`). Re-exported here so model/ has one import point.
export { graphRouter } from '../routing/road.ts';
