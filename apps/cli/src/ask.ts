// `safetrip ask` (ТЗ §4.8–§4.9, §6). Owner: CORE (S1) for wiring + deterministic calculator; answers by @remiel/ai.
// Calculator intents (AI → CORE): sunset_eta, route_howto, nearest_fuel|medical|water, trip_risk.
// Calc records are written to <out>.calc.jsonl; their refs are what the answers cite (DEF-15).
import type { CalcRecord, CompetitionConfig, FeatureFlags, LonLat, NodeId } from '@remiel/contracts';
import type { Embedder } from '@remiel/contracts/ai-runtime';
import { calcCitation } from '@remiel/contracts';
import { answerQuestions, type DenseIndex, type AskAnswer, type AskCalculationContext, type AskCalculationResult, type AskKbPlace, type AskQuestion } from '@remiel/ai';
import { calc, model, num, parse, sun, time } from '@remiel/core';
import type { MitigationDefinition } from '@remiel/core/mitigations';
import { assessTrips } from './assess.ts';
import { sacredRulesFrom } from './kbrules.ts';
import type { InputLine } from './jsonl.ts';

export interface AskInput {
  questions: readonly InputLine[];
  trips: readonly InputLine[];
  graph: parse.RoadGraph | null;
  places: readonly unknown[];
  competition: CompetitionConfig;
  catalogue: readonly MitigationDefinition[];
  features: FeatureFlags;
  root: string;
  embedder?: Embedder;
  denseIndex?: DenseIndex;
}

const KB_TYPE: Record<string, string> = { nearest_fuel: 'fuel_station', nearest_medical: 'medical_facility', nearest_water: 'water_source' };

/** Kinds of place that can name a route end found only by its node, best first. Businesses are not landmarks. */
const END_TYPES = ['settlement', 'natural_landmark', 'sacred_site', 'viewpoint', 'museum', 'attraction', 'heritage_site', 'protected_area'];
/** Two road nodes this close are one destination: a place's own node and a trip's point beside it. */
const SAME_SPOT_KM = 3;

function sameSpot(graph: parse.RoadGraph, a: NodeId, b: NodeId): boolean {
  const p = graph.nodes.get(a)?.coordinates;
  const q = graph.nodes.get(b)?.coordinates;
  if (!p || !q) return false;
  const rad = Math.PI / 180;
  const x = (q[0] - p[0]) * rad * Math.cos(((p[1] + q[1]) / 2) * rad);
  const y = (q[1] - p[1]) * rad;
  return Math.hypot(x, y) * 6371 <= SAME_SPOT_KM;
}

/** The hours and minutes the answer spells out. */
function hoursOf(minutes: number): { drive_h?: number; drive_h_min?: number } {
  return minutes >= 60 ? { drive_h: Math.floor(minutes / 60), drive_h_min: minutes % 60 } : {};
}

function endIds(values: Record<string, unknown>): { from_place_id?: string; to_place_id?: string } {
  const from = values['from_place_id'];
  const to = values['to_place_id'];
  return { ...(typeof from === 'string' ? { from_place_id: from } : {}), ...(typeof to === 'string' ? { to_place_id: to } : {}) };
}

function str(x: unknown): string | null {
  if (typeof x === 'string' && x.trim()) return x.trim();
  if (typeof x === 'number' && Number.isFinite(x)) return String(x);
  return null;
}

/** Tolerant question reader (ТЗ L150–L151; synonyms per contracts QuestionContext). */
function toQuestion(l: InputLine): AskQuestion {
  const o = (l.ok && l.value && typeof l.value === 'object' && !Array.isArray(l.value)) ? l.value as Record<string, unknown> : {};
  const ctxRaw = (o['context'] ?? o['ctx']) as Record<string, unknown> | undefined;
  const c = ctxRaw && typeof ctxRaw === 'object' ? ctxRaw : {};
  const pickc = (...ks: string[]) => { for (const k of ks) { const v = str(c[k]); if (v !== null) return v; } return null; };
  const lang = str(o['lang'] ?? o['language']);
  return {
    qid: str(o['qid'] ?? o['id'] ?? o['question_id']) ?? `line-${l.line}`,
    lang: lang === 'kk' || lang === 'ru' || lang === 'en' ? lang : null,
    question: str(o['question'] ?? o['text'] ?? o['q']) ?? '',
    context: ctxRaw ? {
      trip_id: pickc('trip_id', 'tripId', 'trip') ?? str(o['trip_id']),
      node: pickc('node', 'current_node', 'at', 'position', 'from'),
      target: pickc('target', 'to', 'destination', 'goal'),
      now: pickc('now', 'time', 'at_time', 'current_time'),
      fuel_fraction: pickc('fuel_fraction', 'fuel', 'fuel_left'),
      range_km: pickc('range_km', 'fuel_km', 'remaining_range_km'),
    } : (str(o['trip_id']) ? { trip_id: str(o['trip_id']) } : null),
  };
}

export async function answerAll(inp: AskInput): Promise<{ answers: AskAnswer[]; calc: Record<string, unknown>[] }> {
  const graph = inp.graph;
  const tripsById = new Map<string, model.TripEvaluation>();
  const riskById = new Map<string, string>();
  const questions = inp.questions.map(toQuestion);
  // Only the trips the questions refer to are assessed; a line without a readable ID is kept.
  const wanted = new Set(questions.map((q) => q.context?.trip_id).filter((id): id is string => !!id));
  const trips = inp.trips.filter((l) => {
    const v = l.ok && l.value && typeof l.value === 'object' ? l.value as Record<string, unknown> : null;
    const id = v ? str(v['trip_id'] ?? v['tripId'] ?? v['id']) : null;
    return id === null || wanted.has(id);
  });
  if (graph && trips.length) {
    const res = assessTrips(trips, graph, { competition: inp.competition, catalogue: inp.catalogue, hasSacredRules: sacredRulesFrom(inp.places) });
    res.evaluations.forEach((ev, i) => { if (!tripsById.has(ev.trip_id)) { tripsById.set(ev.trip_id, ev); riskById.set(ev.trip_id, String(res.records[i]!['risk'])); } });
  }
  const places = inp.places as AskKbPlace[];
  const calcRows: CalcRecord[] = [];
  const refs = new Map<string, string>();
  const emit = (owner: string, part: string, qid: string, values: Record<string, unknown>, method: string): `calc:${string}#${string}` => {
    let p = part;
    let ref = calcCitation(owner, p);
    const body = JSON.stringify(values);
    if (refs.has(ref) && refs.get(ref) !== body) { p = `${part}:${qid}`; ref = calcCitation(owner, p); }
    if (!refs.has(ref)) {
      refs.set(ref, body);
      calcRows.push({ ref, owner_id: owner, part: p, title: { ru: 'Расчёт для ответа', kk: 'Жауапқа арналған есеп', en: 'Calculation for the answer' }, values: values as CalcRecord['values'], inputs: { qid }, method });
    }
    return ref;
  };

  /** The place a route end is shown as: the one named, else the best-known KB place at that node. */
  const placeAt = (node: string): AskKbPlace | undefined => places
    .filter((p) => p.graph?.node_id === node && END_TYPES.includes(p.type))
    .sort((a, b) => END_TYPES.indexOf(a.type) - END_TYPES.indexOf(b.type) || (a.id < b.id ? -1 : 1))[0];
  // Names go into the record, so every figure inside a name is backed by the cited calculation.
  const routeEnds = (origin: AskKbPlace | undefined, from: string, named: AskKbPlace | undefined, to: string) => {
    const start = origin ?? placeAt(from);
    const finish = named ?? placeAt(to);
    return {
      ...(start ? { from_place_id: start.id, from_name: { ...start.names } as Record<string, string> } : {}),
      ...(finish ? { to_place_id: finish.id, to_name: { ...finish.names } as Record<string, string> } : {}),
    };
  };

  const calculate = (req: AskCalculationContext): AskCalculationResult | null => {
    const q = req.question;
    const c = q.context ?? {};
    const tripId = c.trip_id ?? null;
    const ev = tripId ? tripsById.get(tripId) ?? null : null;
    const owner = tripId ?? q.qid;
    if (req.intent === 'trip_risk') {
      const r = tripId ? riskById.get(tripId) : undefined;
      if (!r || r === 'insufficient_data') return null;
      const values = { trip_id: tripId, risk: r };
      const ref = emit(owner, 'risk', q.qid, values, 'safetrip assess (ТЗ §4.5–§4.6)');
      return { citation: ref, facts: { intent: 'trip_risk', risk: r as 'green' | 'yellow' | 'red' }, record: { ref, values } };
    }
    if (!graph) return null;
    const isRoute = req.intent === 'sunset_eta' || req.intent === 'route_howto';
    // A start named in the question replaces the traveller's position, for routes only.
    const origin = isRoute ? req.originPlace : undefined;
    const from = origin ? origin.graph?.node_id ?? null : c.node ?? null;
    if (!from || !graph.nodes.has(from)) return null;
    if (isRoute) {
      const named = req.targetPlace;
      if (named && !named.graph?.node_id) return null;
      let target = named?.graph?.node_id ?? c.target ?? null;
      // The preset point wins over a named place beside it: both mean the same spot.
      if (named && c.target && c.target !== from && sameSpot(graph, c.target, target!)) target = c.target;
      if (!target || target === from) return null;
      const nowP = c.now ? time.parseIso(c.now) : null;
      // ТЗ §4.2: arrival includes stops. When the traveller stands at a point of the planned trip and the target
      // comes later that day, the planned legs and the stops between them decide the arrival, counted from `now`.
      const planned = nowP && ev && !origin ? plannedStretch(ev, graph, from, target) : null;
      const r = planned ? { ok: true as const, edges: planned.edges, length_nkm: planned.length_nkm }
        : model.graphRouter.lexShortest(graph, from, target);
      if (!r.ok || num.kmRounded1(r.length_nkm) <= 0) return null;
      let drive = 0;
      for (const ei of r.edges) {
        const e = graph.edges[ei]!;
        if (!e.surface) return null;
        drive += num.driveNs(graph.lenNkm[ei]!, e.surface);
      }
      const elapsed = planned ? drive + planned.stops_ns : drive;
      let arrMs = nowP ? nowP.epoch_ms + Math.floor((nowP.sub_ns + elapsed) / 1_000_000) : null;
      if (arrMs === null && ev?.origin && !origin) {
        // no `now`: use the trip's own schedule (first planned arrival at the target, ТЗ L69)
        const a = ev.days.flatMap((d) => d.arrivals).find((x) => x.node === target && !x.is_day_start && x.arrive.known);
        if (a && a.arrive.known) arrMs = time.instantEpochMs(ev.origin, a.arrive.value);
      }
      const arrival = arrMs !== null ? time.formatIso(arrMs) : null;
      const values: Record<string, unknown> = {
        from, to: target, edges: r.edges.map((i) => graph.edges[i]!.id), distance_km: num.kmRounded1(r.length_nkm),
        drive_min: num.minutesRounded(drive), ...routeEnds(origin, from, named, target), ...hoursOf(num.minutesRounded(drive)), depart_at: nowP ? time.formatIso(nowP.epoch_ms) : null, arrival_at: arrival, arrival_basis: nowP ? 'context.now' : arrival ? 'trip schedule' : null,
        ...(planned ? { stops_min: num.minutesRounded(planned.stops_ns), arrival_basis: 'context.now + planned legs and stops (trip schedule)' } : {}),
      };
      if (req.intent === 'route_howto') {
        const ref = emit(owner, 'route', q.qid, values, 'lexicographic shortest path (ADR-003); 60·len/speed (ТЗ L69)');
        const facts = { intent: 'route_howto' as const, ...endIds(values), distance_km: values['distance_km'] as number, drive_min: values['drive_min'] as number, ...(arrival ? { arrival_at: arrival } : {}) };
        return { citation: ref, facts, record: { ref, values } };
      }
      if (arrMs === null) return null;
      const sunset = sunsetFor(ev, graph, target, arrMs);
      if (!sunset) return null;
      const marginNs = (sunset.ms - arrMs) * 1_000_000;
      values['sunset_at'] = time.formatIso(sunset.ms);
      values['sunset_source'] = sunset.source;
      values['margin_min'] = num.minutesRounded(marginNs);
      const ref = emit(owner, 'route', q.qid, values, `arrival = now + drive${planned ? ' + planned stops' : ''}; sunset from ${sunset.source} (ТЗ L69, DEF-05)`);
      return { citation: ref, facts: { intent: 'sunset_eta', ...endIds(values), arrival_at: arrival!, sunset_at: values['sunset_at'] as string, margin_min: values['margin_min'] as number }, record: { ref, values } };
    }
    // nearest_* (ТЗ §4.8): by route length, ties → smaller id
    const type = KB_TYPE[req.intent];
    if (!type) return null;
    type Candidate = { id: string; node: NodeId; inputOnly?: true; name?: string };
    let cands: Candidate[] = places.filter((p) => p.type === type && p.graph?.node_id).map((p) => ({ id: p.id, node: p.graph!.node_id! }));
    if (req.intent === 'nearest_fuel' && ev) {
      const open = (ev.input.fuel_stations ?? []).filter((s) => s.available);
      const avail = new Set(open.map((s) => s.node));
      const fromTrip: Candidate[] = open.filter((s) => s.place_id).map((s) => ({ id: s.place_id!, node: s.node }));
      const kbAt = cands.filter((x) => avail.has(x.node) && !fromTrip.some((y) => y.id === x.id));
      // A station the scenario lists by node only, with no KB station there, is still an available station (ТЗ §4.3, §4.8).
      const nodeOnly: Candidate[] = open.filter((s) => !s.place_id && !kbAt.some((x) => x.node === s.node) && graph.nodes.has(s.node))
        .map((s) => ({ id: s.node, node: s.node, inputOnly: true, ...(s.name ? { name: s.name } : {}) }));
      cands = [...fromTrip, ...kbAt, ...nodeOnly];
    }
    let best: (Candidate & { len: number; edges: number[] }) | null = null;
    for (const cd of cands) {
      const r = model.graphRouter.lexShortest(graph, from, cd.node);
      if (!r.ok) continue;
      if (!best || r.length_nkm < best.len || (r.length_nkm === best.len && cd.id < best.id)) best = { ...cd, len: r.length_nkm, edges: [...r.edges] };
    }
    if (!best) return null;
    const station = best.inputOnly ? { station_node: best.node, ...(best.name ? { station_name: best.name } : {}) } : {};
    const values = { from, place_id: best.id, node: best.node, distance_km: num.kmRounded1(best.len), edges: best.edges.map((i) => graph.edges[i]!.id), ...station };
    const ref = emit(owner, req.intent, q.qid, values, 'nearest by exact route length, ties by id (ТЗ §4.8)');
    return { citation: ref, facts: { intent: req.intent, place_id: best.id, distance_km: values.distance_km, ...station }, record: { ref, values } };
  };

  // A failure after model setup must be visible: answers continue in keyword mode. One line per component.
  const failed = new Set<string>();
  const onRuntimeError = (component: 'dense' | 'llm', error: unknown) => {
    if (failed.has(component)) return;
    failed.add(component);
    const reason = (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, ' ');
    process.stderr.write(`safetrip ask: warning: ${component} runtime failed (${reason}); continuing with keyword retrieval\n`);
  };
  const answers = await answerQuestions(questions, {
    places, calculate, onRuntimeError, mode: 'competition',
    features: { 'ai.dense': Boolean(inp.embedder), 'ai.llm': false },
    ...(inp.embedder ? { embedder: inp.embedder } : {}),
    ...(inp.denseIndex ? { denseIndex: inp.denseIndex } : {}),
  });
  return { answers, calc: calcRows.map((r) => calc.orderCalc(r)) };
}

/**
 * The planned stretch from `from` to `target` on one day of the trip, including mandatory waypoints
 * and any dwell time before arrival. A direct leg without stops uses the ordinary routing result.
 */
function plannedStretch(ev: model.TripEvaluation, graph: parse.RoadGraph, from: NodeId, target: NodeId):
  { edges: number[]; length_nkm: number; stops_ns: number } | null {
  const edgeIndex = new Map(graph.edges.map((e, i) => [e.id, i]));
  for (const day of ev.days) {
    for (const [i, start] of day.arrivals.entries()) {
      if (start.node !== from) continue;
      const end = day.arrivals.slice(i + 1).find((a) => a.node === target);
      if (!end) continue;
      if (!start.depart.known || !end.arrive.known) return null;
      const legs = day.legs.filter((leg) => leg.index >= start.index && leg.index < end.index);
      if (!legs.length || legs.some((leg) => !leg.edges.known || !leg.drive_ns.known || !leg.distance_nkm.known)) return null;
      const drive = legs.reduce((sum, leg) => sum + (leg.drive_ns.known ? leg.drive_ns.value : 0), 0);
      const stops = end.arrive.value.t - start.depart.value.t - drive;
      if (stops < 0 || (stops === 0 && legs.length === 1)) return null;
      const edges = legs.flatMap((leg) => (leg.edges.known ? leg.edges.value : []).map((v) => edgeIndex.get(v.edge_id)));
      if (edges.some((e) => e === undefined)) return null;
      const length = legs.reduce((sum, leg) => sum + (leg.distance_nkm.known ? leg.distance_nkm.value : 0), 0);
      return { edges: edges as number[], length_nkm: length, stops_ns: stops };
    }
  }
  return null;
}

function sunsetFor(ev: model.TripEvaluation | null, graph: parse.RoadGraph, node: NodeId, arrMs: number): { ms: number; source: 'input' | 'noaa' | 'noaa_regional' } | null {
  if (ev) {
    const ws = ev.input.days.flatMap((d) => d.night_windows ?? []).filter((w) => w.node === node);
    const parsed = ws.map((w) => ({ s: time.parseIso(w.sunset_at), r: time.parseIso(w.next_sunrise_at) })).filter((x) => x.s && x.r)
      .sort((a, b) => a.s!.epoch_ms - b.s!.epoch_ms);
    const hit = parsed.find((x) => arrMs < x.r!.epoch_ms);
    if (hit) return { ms: hit.s!.epoch_ms, source: 'input' };
  }
  const coords: LonLat | null = graph.nodes.get(node)?.coordinates ?? null;
  // Same stand-in as `assess` for a trip node without coordinates (model/night.ts); without a trip, no guess.
  const point = coords ?? (ev ? model.regionalReference([...graph.nodes.values()].map((n) => n.coordinates)).point : null);
  if (!point) return null;
  const { y, m, d } = time.localDate(arrMs);
  const st = sun.sunTimes(point, y, m, d).sunset;
  return st === null ? null : { ms: st, source: coords ? 'noaa' : 'noaa_regional' };
}
