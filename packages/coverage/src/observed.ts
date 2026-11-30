// Per-edge observed layer: match logged samples to road geometry and summarise what the phone saw.
import { readingOf } from './samples.ts';
import type { SignalReading, SignalSample } from './samples.ts';

export interface ObservedEdgeInput {
  readonly id: string;
  /** [longitude, latitude] polyline; edges without geometry cannot be matched. */
  readonly geometry: readonly (readonly [number, number])[] | null;
}

export interface ObservedOptions {
  /** Current time, Unix milliseconds (injected). */
  readonly now: number;
  /** Use only samples of this operator (case-insensitive). Coverage differs between operators. */
  readonly operator?: string;
  readonly maxAgeMs?: number;
  readonly maxAccuracyM?: number;
  /** A sample farther than this from every road is not used. */
  readonly maxDistanceM?: number;
  /** A second road this close to the best match makes the sample ambiguous. */
  readonly ambiguityM?: number;
  /** Road length that one sample stands for, on each side of the matched point. */
  readonly reachM?: number;
  /** Share of the edge that readings of one kind must span before the edge gets that state. */
  readonly minFraction?: number;
}

export const OBSERVED_DEFAULTS = {
  maxAgeMs: 180 * 24 * 3600 * 1000,
  maxAccuracyM: 50,
  maxDistanceM: 50,
  ambiguityM: 10,
  reachM: 250,
  minFraction: 0.5,
} as const;

export type ObservedState = 'covered' | 'no_signal' | 'unknown';

export interface ObservedEdge {
  readonly edgeId: string;
  /** 'unknown' also covers edges where the readings span too little of the road. */
  readonly state: ObservedState;
  readonly lastSeenAt: number;
  /** Matched samples, including ambiguous signal readings. */
  readonly count: number;
  readonly coveredCount: number;
  readonly noSignalCount: number;
  /** Shares of the edge length, 0..1. A newer reading replaces an older one at the same place. */
  readonly coveredFraction: number;
  readonly noSignalFraction: number;
  readonly operators: readonly string[];
}

export interface ObservedLayer {
  readonly operator: string | null;
  readonly builtAt: number;
  /** Sorted by edge ID. */
  readonly edges: readonly ObservedEdge[];
  readonly samples: {
    readonly used: number;
    readonly otherOperator: number;
    readonly stale: number;
    readonly inaccurate: number;
    readonly unmatched: number;
    readonly ambiguous: number;
  };
}

const M_PER_DEG = 111_195;
/** Grid cell in degrees; larger than any sensible match distance at the latitudes of Kazakhstan. */
const CELL = 0.01;
const cellKey = (x: number, y: number) => `${x}:${y}`;

interface Match {
  readonly distanceM: number;
  readonly alongM: number;
  readonly lengthM: number;
}

/** Closest point of a polyline in a local metric plane centred on the sample. */
function matchLine(sample: SignalSample, line: NonNullable<ObservedEdgeInput['geometry']>): Match {
  const kx = M_PER_DEG * Math.cos((sample.lat * Math.PI) / 180);
  let distanceM = Infinity, alongM = 0, lengthM = 0;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1]![0] - sample.lon) * kx, ay = (line[i - 1]![1] - sample.lat) * M_PER_DEG;
    const dx = (line[i]![0] - sample.lon) * kx - ax, dy = (line[i]![1] - sample.lat) * M_PER_DEG - ay;
    const square = dx * dx + dy * dy;
    const t = square === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / square));
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    const part = Math.sqrt(square);
    if (distance < distanceM) { distanceM = distance; alongM = lengthM + t * part; }
    lengthM += part;
  }
  return { distanceM, alongM, lengthM };
}

/** Both directions of one road segment share this key. */
function shapeKey(line: NonNullable<ObservedEdgeInput['geometry']>): string {
  const forward = line.map(p => `${p[0]},${p[1]}`);
  const a = forward.join(';'), b = forward.reverse().join(';');
  return a < b ? a : b;
}

/** Index only the edges that pass near a sample, so that a regional graph stays cheap. */
function nearbyEdges(samples: readonly SignalSample[], edges: readonly ObservedEdgeInput[]) {
  const wanted = new Map<string, ObservedEdgeInput[]>();
  for (const { lon, lat } of samples) {
    const x = Math.floor(lon / CELL), y = Math.floor(lat / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) wanted.set(cellKey(x + dx, y + dy), []);
  }
  if (!wanted.size) return wanted;
  for (const edge of edges) {
    const line = edge.geometry;
    if (!line || line.length < 2) continue;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1]!, [bx, by] = line[i]!;
      const x1 = Math.floor(Math.max(ax, bx) / CELL), y1 = Math.floor(Math.max(ay, by) / CELL);
      for (let x = Math.floor(Math.min(ax, bx) / CELL); x <= x1; x++) {
        for (let y = Math.floor(Math.min(ay, by) / CELL); y <= y1; y++) {
          const bucket = wanted.get(cellKey(x, y));
          if (bucket && bucket[bucket.length - 1] !== edge) bucket.push(edge);
        }
      }
    }
  }
  return wanted;
}

interface Hit {
  readonly at: number;
  readonly reading: SignalReading;
  readonly alongM: number;
  readonly operator: string | null;
}

/** Paint intervals from oldest to newest and measure the share of each reading. */
function fractions(hits: readonly Hit[], lengthM: number, reachM: number) {
  type Span = { from: number; to: number; reading: SignalReading };
  let spans: Span[] = [];
  for (const hit of hits) {
    if (hit.reading === 'unknown') continue;
    const from = Math.max(0, hit.alongM - reachM), to = Math.min(lengthM, hit.alongM + reachM);
    const next: Span[] = [{ from, to, reading: hit.reading }];
    for (const span of spans) {
      if (span.from < from) next.push({ ...span, to: Math.min(span.to, from) });
      if (span.to > to) next.push({ ...span, from: Math.max(span.from, to) });
    }
    spans = next;
  }
  const share = (reading: SignalReading) => lengthM <= 0 ? 0 : Math.min(1, spans.reduce(
    (sum, span) => sum + (span.reading === reading ? Math.max(0, span.to - span.from) : 0), 0) / lengthM);
  return { covered: share('covered'), noSignal: share('no_signal') };
}

export function buildObservedLayer(
  samples: readonly SignalSample[], edges: readonly ObservedEdgeInput[], options: ObservedOptions,
): ObservedLayer {
  const config = { ...OBSERVED_DEFAULTS, ...options };
  const operator = options.operator?.trim().toLowerCase() || null;
  const counts = { used: 0, otherOperator: 0, stale: 0, inaccurate: 0, unmatched: 0, ambiguous: 0 };
  const eligible = samples.filter(sample => {
    if (operator !== null && sample.operator?.toLowerCase() !== operator) counts.otherOperator++;
    else if (config.now - sample.at > config.maxAgeMs) counts.stale++;
    else if (sample.accuracyM > config.maxAccuracyM) counts.inaccurate++;
    else return true;
    return false;
  });
  // A total order makes the result independent of the order of the input.
  eligible.sort((a, b) => a.at - b.at || (readingOf(a) < readingOf(b) ? -1 : readingOf(a) > readingOf(b) ? 1 : 0)
    || a.lat - b.lat || a.lon - b.lon);
  const grid = nearbyEdges(eligible, edges);
  const byEdge = new Map<string, { lengthM: number; hits: Hit[] }>();
  for (const sample of eligible) {
    // The neighbouring cells hold roads just across a cell border.
    const x = Math.floor(sample.lon / CELL), y = Math.floor(sample.lat / CELL);
    const candidates = new Set<ObservedEdgeInput>();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) for (const edge of grid.get(cellKey(x + dx, y + dy)) ?? []) candidates.add(edge);
    }
    const matches = [...candidates]
      .map(edge => ({ edge, ...matchLine(sample, edge.geometry!) }))
      .filter(match => match.distanceM <= config.maxDistanceM);
    if (!matches.length) { counts.unmatched++; continue; }
    const best = Math.min(...matches.map(match => match.distanceM));
    const close = matches.filter(match => match.distanceM <= best + config.ambiguityM);
    if (new Set(close.map(match => shapeKey(match.edge.geometry!))).size > 1) { counts.ambiguous++; continue; }
    counts.used++;
    for (const match of close) {
      let entry = byEdge.get(match.edge.id);
      if (!entry) byEdge.set(match.edge.id, entry = { lengthM: match.lengthM, hits: [] });
      entry.hits.push({ at: sample.at, reading: readingOf(sample), alongM: match.alongM, operator: sample.operator });
    }
  }
  const observed = [...byEdge].sort(([a], [b]) => (a < b ? -1 : 1)).map(([edgeId, { lengthM, hits }]): ObservedEdge => {
    const share = fractions(hits, lengthM, config.reachM);
    const covered = share.covered >= config.minFraction, silent = share.noSignal >= config.minFraction;
    let state: ObservedState = covered ? 'covered' : silent ? 'no_signal' : 'unknown';
    if (covered && silent) {
      state = hits.findLast(hit => hit.reading !== 'unknown')!.reading;
    }
    return {
      edgeId, state, lastSeenAt: hits[hits.length - 1]!.at, count: hits.length,
      coveredCount: hits.filter(hit => hit.reading === 'covered').length,
      noSignalCount: hits.filter(hit => hit.reading === 'no_signal').length,
      coveredFraction: Math.round(share.covered * 1000) / 1000,
      noSignalFraction: Math.round(share.noSignal * 1000) / 1000,
      operators: [...new Set(hits.flatMap(hit => hit.operator === null ? [] : [hit.operator]))].sort(),
    };
  });
  return { operator, builtAt: config.now, edges: observed, samples: counts };
}
