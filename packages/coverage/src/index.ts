// @remiel/coverage: signal coverage observed by this device. App-side only.
export {
  EXPORT_FORMAT, EXPORT_VERSION, MAX_IMPORT_CHARS, NETWORK_TYPES,
  exportSamples, importSamples, mergeSamples, parseSample, readingOf,
} from './samples.ts';
export type { ImportResult, NetworkType, SignalReading, SignalSample } from './samples.ts';
export { OBSERVED_DEFAULTS, buildObservedLayer } from './observed.ts';
export type { ObservedEdge, ObservedEdgeInput, ObservedLayer, ObservedOptions, ObservedState } from './observed.ts';
export { OBSERVED_SOURCE, applyObservedLayer } from './apply.ts';
