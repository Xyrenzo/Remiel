// `safetrip assess` pipeline (ТЗ §6, §4.1–§4.7). Owner: CORE (S1).
// trips.jsonl → parse → graph → TripEvaluation → RISK (factors, level, mitigations, summaries) → assess.jsonl
// + calc sidecar <out>.calc.jsonl. Pure function `assessTrips` is used by tests and by the app bridge.
import type { AssessRecord, CalcRecord, CompetitionConfig, CoreWarning, SegmentOut } from '@remiel/contracts';
import { ASSESS_KEY_ORDER, calcCitation } from '@remiel/contracts';
import * as calc from '@remiel/core/calc';
import * as model from '@remiel/core/model';
import * as num from '@remiel/core/num';
import * as parse from '@remiel/core/parse';
import * as risk from '@remiel/core/risk';
import type { MitigationDefinition } from '@remiel/core/mitigations';
import { ordered, type InputLine } from './jsonl.ts';

export interface AssessResult {
  records: Record<string, unknown>[];
  calc: Record<string, unknown>[];
  evaluations: model.TripEvaluation[];
}

export interface AssessOptions {
  competition: CompetitionConfig;
  catalogue: readonly MitigationDefinition[];
  router?: model.RouterPort;
  /** true when the offline KB has visitor rules for this place (sacred_site_rules cites kb:place:<id>#rules). */
  hasSacredRules?: (placeId: string) => boolean;
}

function segmentsOf(ev: model.TripEvaluation, warnings: CoreWarning[]): SegmentOut[] {
  const out: SegmentOut[] = [];
  for (const d of ev.days) for (const l of d.legs) {
    if (!l.distance_nkm.known || !l.drive_ns.known || !l.edges.known) {
      const u = (!l.edges.known ? l.edges : !l.distance_nkm.known ? l.distance_nkm : l.drive_ns) as model.Unknown;
      warnings.push({ code: 'segment_unknown', path: `days[${d.index}].nodes`, message: `segment ${l.id}: distance/time unknown (${u.reason}: ${u.missing.join(', ')})` });
      continue;
    }
    const s: SegmentOut = {
      id: l.id, distance_km: num.kmRounded1(l.distance_nkm.value), drive_min: num.minutesRounded(l.drive_ns.value),
      day: d.day, from: l.from, to: l.to, edges: l.edges.value.map((e) => e.edge_id),
    };
    if (l.arrive.known) s.arrive_at = l.arrive.value.iso;
    out.push(s);
  }
  return out;
}

export function assessTrips(lines: readonly InputLine[], graph: parse.RoadGraph, opts: AssessOptions): AssessResult {
  const records: Record<string, unknown>[] = [];
  const calcRows: Record<string, unknown>[] = [];
  const evaluations: model.TripEvaluation[] = [];
  const seen = new Map<string, number>();
  for (const ln of lines) {
    const fallback = `line-${ln.line}`;
    const parsed = ln.ok ? parse.parseTrip(ln.value, fallback) : parse.parseTrip(null, idFromRaw(ln.raw) ?? fallback);
    const ev = model.buildEvaluation(parsed, graph, opts.router ? { router: opts.router } : {});
    const warnings: CoreWarning[] = [];
    if (!ln.ok) warnings.push({ code: 'parse_error', path: `$line${ln.line}`, message: `invalid JSON: ${ln.error}` });
    warnings.push(...ev.warnings);
    // DEF-07 data-quality warnings for edges on this trip's path
    if (ev.edges.known) {
      const done = new Set<string>();
      for (const e of ev.edges.value) if (e.edge.defaulted_flags.length && !done.has(e.edge_id)) {
        done.add(e.edge_id);
        warnings.push({ code: 'edge_flag_defaulted', path: `graph.edge[${e.edge_id}]`, message: `edge ${e.edge_id}: missing flags [${e.edge.defaulted_flags.join(',')}] read as false (DEF-07)` });
      }
    }
    const n = (seen.get(ev.trip_id) ?? 0) + 1;
    seen.set(ev.trip_id, n);
    if (n > 1) warnings.push({ code: 'trip_id_duplicate', path: 'trip_id', message: `trip_id ${ev.trip_id} occurs ${n} times` });
    const segments = segmentsOf(ev, warnings);
    const r = risk.assessCompetitionRisk(ev, opts.catalogue, { missingPolicy: opts.competition.missingPolicy, ...(opts.hasSacredRules ? { hasSacredRules: opts.hasSacredRules } : {}) });
    const rec: AssessRecord = {
      trip_id: ev.trip_id,
      risk: r.risk,
      segments,
      factors: r.factors,
      mitigations: r.mitigations,
      summary_ru: r.summary_ru,
      summary_kk: r.summary_kk,
      summary_en: r.summary_en,
      missing_fields: r.missing_fields,
      warnings,
      calc_ref: calcCitation(ev.trip_id, 'route'),
    };
    records.push(ordered(rec, ASSESS_KEY_ORDER));
    for (const c of calc.tripCalcRecords(ev) as CalcRecord[]) calcRows.push(calc.orderCalc(c));
    evaluations.push(ev);
  }
  return { records, calc: calcRows, evaluations };
}

function idFromRaw(raw: string | undefined): string | null {
  const m = raw ? /"trip_id"\s*:\s*"([^"\\]{1,100})"/u.exec(raw) : null;
  return m ? m[1]! : null;
}
