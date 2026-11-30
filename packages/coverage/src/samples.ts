// Logged signal samples and their JSON exchange format. Pure functions: the app injects time and storage.

export const NETWORK_TYPES = ['2G', '3G', '4G', '5G', 'none', 'unknown'] as const;
export type NetworkType = (typeof NETWORK_TYPES)[number];

export interface SignalSample {
  /** Unix milliseconds. */
  readonly at: number;
  readonly lat: number;
  readonly lon: number;
  /** GPS horizontal accuracy in metres. */
  readonly accuracyM: number;
  /** Android SignalStrength.getLevel(), 0..4; null when the platform gave none. */
  readonly signalLevel: 0 | 1 | 2 | 3 | 4 | null;
  /** 'none' means the modem reports no cellular service. Wi-Fi is not a cellular network. */
  readonly networkType: NetworkType;
  /** Operator of the SIM that was measured; null when unknown. */
  readonly operator: string | null;
}

export type SignalReading = 'covered' | 'no_signal' | 'unknown';

/**
 * 'none' is the only evidence of no signal. A registered network with level 0 or no level is ambiguous:
 * Android uses level 0 for both "very weak" and "not known".
 */
export function readingOf(sample: SignalSample): SignalReading {
  if (sample.networkType === 'none') return 'no_signal';
  if (sample.networkType === 'unknown' || sample.signalLevel === null || sample.signalLevel === 0) return 'unknown';
  return 'covered';
}

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Validate one untrusted record. Returns a copy with only the known fields, or null. */
export function parseSample(value: unknown): SignalSample | null {
  if (typeof value !== 'object' || value === null) return null;
  const { at, lat, lon, accuracyM, signalLevel, networkType, operator } = value as Record<string, unknown>;
  if (!inRange(at, 0, 8.64e15) || !Number.isInteger(at)) return null;
  if (!inRange(lat, -90, 90) || !inRange(lon, -180, 180) || !inRange(accuracyM, 0, 1e7)) return null;
  if (signalLevel !== null && !(inRange(signalLevel, 0, 4) && Number.isInteger(signalLevel))) return null;
  if (!NETWORK_TYPES.includes(networkType as NetworkType)) return null;
  if (operator !== null && (typeof operator !== 'string' || operator.length > 100)) return null;
  return {
    at, lat, lon, accuracyM, signalLevel: signalLevel as SignalSample['signalLevel'],
    networkType: networkType as NetworkType, operator: operator?.trim() || null,
  };
}

export const EXPORT_FORMAT = 'remiel.coverage-observations';
export const EXPORT_VERSION = 1;
export const MAX_IMPORT_CHARS = 20_000_000;

const sampleKey = (s: SignalSample) =>
  JSON.stringify([s.at, s.lat, s.lon, s.operator, s.networkType, s.signalLevel, s.accuracyM]);

const compareSamples = (a: SignalSample, b: SignalSample) => {
  if (a.at !== b.at) return a.at - b.at;
  const left = sampleKey(a), right = sampleKey(b);
  return left < right ? -1 : left > right ? 1 : 0;
};

/** Union of sample lists without exact duplicates, ordered by time. */
export function mergeSamples(...lists: readonly (readonly SignalSample[])[]): SignalSample[] {
  const unique = new Map<string, SignalSample>();
  for (const list of lists) for (const sample of list) unique.set(sampleKey(sample), sample);
  return [...unique.values()].sort(compareSamples);
}

export function exportSamples(samples: readonly SignalSample[], exportedAt: number): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt, samples: mergeSamples(samples) });
}

export interface ImportResult {
  readonly samples: SignalSample[];
  /** Records that failed validation and were skipped. */
  readonly rejected: number;
}

/** Throws on a file that is not an observation export; skips and counts invalid records inside one. */
export function importSamples(text: string): ImportResult {
  if (text.length > MAX_IMPORT_CHARS) throw new Error('Observation file is too large');
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('Observation file is not valid JSON');
  }
  const { format, version, samples } = (doc ?? {}) as Record<string, unknown>;
  if (format !== EXPORT_FORMAT || version !== EXPORT_VERSION || !Array.isArray(samples)) {
    throw new Error('Not a Remiel coverage observation export (version 1)');
  }
  const parsed = samples.map(parseSample);
  const valid = parsed.filter((sample): sample is SignalSample => sample !== null);
  return { samples: mergeSamples(valid), rejected: parsed.length - valid.length };
}
