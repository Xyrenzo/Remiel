import { kbCitation } from '@remiel/contracts';
import {
  gtFraction, kmRounded1, minutesRounded, nanoToNumber, ratioCmp, ratioRounded, SCALE_N, THRESH,
} from '../num/index.ts';
import type { K } from '../model/index.ts';
import { provenanceSource, provenanceStatus, type RoadProvenance } from '../parse/provenance.ts';
import { checkedArrivals, knownEdges, valueOf } from './observations.ts';
import type { Evidence, Factor, FactorCode, FactorRule, RiskOptions, TripEvaluation } from './types.ts';

type Check = boolean | null;
type Location = Pick<Factor, 'segment' | 'day'>;
type Observation = { matches: Check; evidence?: Evidence };
const unknown: Observation = { matches: null };
const absent: Observation = { matches: false };

function attributeEvidence(provenance: RoadProvenance | undefined, key: string): Evidence {
  const status = provenanceStatus(provenance, key);
  const source = provenanceSource(provenance, key);
  return status ? { [`${key}_status`]: status, ...(source && { [`${key}_source`]: source }) } : {};
}

function and(...values: Check[]): Check {
  if (values.includes(false)) return false;
  return values.includes(null) ? null : true;
}

function or(...values: Check[]): Check {
  if (values.includes(true)) return true;
  return values.includes(null) ? null : false;
}

function greater(value: K<number>, threshold: number): Check {
  return value.known ? value.value > threshold : null;
}

function fromEvents<T>(
  code: FactorCode,
  events: (input: TripEvaluation) => readonly T[],
  location: (event: T) => Location,
  test: (event: T, input: TripEvaluation, options: RiskOptions) => Observation,
  incomplete: (input: TripEvaluation) => boolean = input => !input.edges.known,
): FactorRule {
  return {
    code,
    evaluate(input, options = {}) {
      const factors: Factor[] = [];
      let uncertain = incomplete(input);
      for (const event of events(input)) {
        const { matches, evidence } = test(event, input, options);
        if (matches === null) uncertain = true;
        if (matches) factors.push({ code, ...location(event), evidence: evidence ?? {} });
      }
      return { truth: factors.length ? 'TRUE' : uncertain ? 'UNKNOWN' : 'FALSE', factors, complete: !uncertain };
    },
  };
}

const intervalLocation = (interval: { id: string; end_day: number }): Location => ({
  segment: interval.id, day: interval.end_day,
});
const edgeLocation = (edge: { edge_id: string; day: number }): Location => ({
  segment: edge.edge_id, day: edge.day,
});

const minWater = { num: BigInt(THRESH.waterPerPersonDayL), den: 1n };
function lowWater(input: TripEvaluation): Check {
  const water = input.water.per_person_day_l;
  return water.known ? ratioCmp(water.value, minWater) < 0 : null;
}

function heatEvents(input: TripEvaluation) {
  const hasTripWeatherFactor = new Set<number>();
  return knownEdges(input).filter(edge => {
    const { temp_c } = edge.weather;
    if (temp_c.source !== 'trip' || greater(temp_c.value, THRESH.heatTempNano) !== true) return true;
    if (hasTripWeatherFactor.has(edge.day)) return false;
    hasTripWeatherFactor.add(edge.day);
    return true;
  });
}

function missingCategory(input: TripEvaluation, category: 'fuel_stations' | 'parkings' | 'permit_zones' | 'sacred_points') {
  // F-01: absent key = none (`defaulted` is informational). Only explicit null / invalid values are missing.
  return input.issues.some(issue => issue.path === category);
}

function missingScenario(input: TripEvaluation, category: 'permit_zones' | 'sacred_points') {
  return !input.edges.known || missingCategory(input, category);
}

export const FACTOR_RULES: readonly FactorRule[] = [
  fromEvents('fuel_gap', input => valueOf(input.fuel.intervals) ?? [], intervalLocation, (interval, input) => {
    const range = interval.start_range_nkm;
    const length = interval.length_nkm;
    if (!length.known || !range.known || missingCategory(input, 'fuel_stations')) return unknown;
    return {
      matches: gtFraction(length.value, THRESH.fuelGapNum, THRESH.fuelGapDen, range.value),
      evidence: {
        distance_km: kmRounded1(length.value),
        available_range_km: ratioRounded({ num: range.value.num, den: range.value.den * SCALE_N }, 1),
      },
    };
  }, input => !input.fuel.intervals.known || missingCategory(input, 'fuel_stations')),

  fromEvents('no_coverage_long', input => valueOf(input.coverage_gaps) ?? [], intervalLocation, (interval, input) => {
    const matches = or(
      greater(interval.length_nkm, THRESH.noCoverageNkm),
      greater(interval.drive_ns, THRESH.noCoverageNs),
    );
    if (matches !== true) return { matches };
    const evidence: Evidence = {};
    if (interval.length_nkm.known) evidence.distance_km = kmRounded1(interval.length_nkm.value);
    if (interval.drive_ns.known) evidence.drive_min = minutesRounded(interval.drive_ns.value);
    if (input.edges.known) {
      const visits = input.edges.value.slice(interval.first_seq, interval.last_seq + 1);
      const coverage = visits.find(visit => provenanceStatus(visit.provenance, 'no_coverage') === 'unknown') ??
        visits.find(visit => provenanceStatus(visit.provenance, 'no_coverage') === 'inferred') ??
        visits.find(visit => provenanceStatus(visit.provenance, 'no_coverage') === 'observed');
      Object.assign(evidence, attributeEvidence(coverage?.provenance, 'no_coverage'));
    }
    return { matches, evidence };
  }, input => !input.coverage_gaps.known),

  fromEvents('sor_wet', knownEdges, edgeLocation, edge => {
    const rain = edge.weather.rain_72h_mm.value;
    const matches = and(valueOf(edge.flags.sor), greater(rain, THRESH.sorRainNano));
    return { matches, evidence: rain.known ? {
      segment: edge.leg_id, rain_72h_mm: nanoToNumber(rain.value), ...attributeEvidence(edge.provenance, 'sor'),
    } : undefined };
  }),

  fromEvents('after_sunset', checkedArrivals, point => ({ segment: point.node, day: point.day }), point => {
    if (!point.arrive.known || !point.night_windows.known) return unknown;
    const arrival = point.arrive.value;
    let invalidWindow = false;
    for (const { sunset, next_sunrise } of point.night_windows.value) {
      if (next_sunrise.t <= sunset.t) invalidWindow = true;
      if (arrival.t <= sunset.t || arrival.t >= next_sunrise.t) continue;
      return {
        matches: true,
        evidence: { arrival_at: arrival.iso, sunset_at: sunset.iso, next_sunrise_at: next_sunrise.iso },
      };
    }
    return invalidWindow || point.night_windows.value.length === 0 ? unknown : absent;
  }, () => false),

  fromEvents('heat_water', heatEvents, edge => ({ segment: edge.leg_id, day: edge.day }), (edge, input) => {
    const temperature = edge.weather.temp_c.value;
    const water = input.water.per_person_day_l;
    const matches = and(greater(temperature, THRESH.heatTempNano), lowWater(input));
    if (matches !== true || !temperature.known || !water.known) return { matches };
    return {
      matches,
      evidence: { temp_c: nanoToNumber(temperature.value), water_l_per_person_day: ratioRounded(water.value, 3) },
    };
  }, input => !input.edges.known && lowWater(input) !== false),

  fromEvents('single_vehicle_offroad', knownEdges, edgeLocation, (edge, input) => ({
    matches: and(
      input.vehicle.vehicles.known ? input.vehicle.vehicles.value === 1 : null,
      valueOf(edge.offroad_any),
      valueOf(edge.flags.no_coverage),
    ),
    evidence: {
      segment: edge.leg_id, vehicles: 1, offroad: true, no_coverage: true,
      ...attributeEvidence(edge.provenance, 'offroad'),
      ...attributeEvidence(edge.provenance, 'surface'),
      ...attributeEvidence(edge.provenance, 'no_coverage'),
    },
  }), input => !input.edges.known && (!input.vehicle.vehicles.known || input.vehicle.vehicles.value === 1)),

  fromEvents('vehicle_mismatch', knownEdges, edgeLocation, (edge, input) => {
    const fourWheel = input.vehicle.four_wd;
    const matches = and(valueOf(edge.flags.requires_4wd), fourWheel.known ? !fourWheel.value : null);
    return { matches, evidence: {
      segment: edge.leg_id, requires_4wd: true, drive: input.vehicle.drive_raw,
      ...attributeEvidence(edge.provenance, 'requires_4wd'),
    } };
  }, input => !input.edges.known && valueOf(input.vehicle.four_wd) !== true),

  fromEvents('long_drive', input => input.days, day => ({ segment: `day-${day.day}`, day: day.day }), day => ({
    matches: greater(day.drive_ns, THRESH.longDriveNs),
    evidence: day.drive_ns.known ? { drive_min: minutesRounded(day.drive_ns.value) } : undefined,
  }), () => false),

  fromEvents('wind_dust', knownEdges, edgeLocation, edge => {
    const gust = edge.weather.gust_m_s.value;
    const matches = and(valueOf(edge.flags.open_terrain), greater(gust, THRESH.windGustNano));
    return { matches, evidence: gust.known ? {
      segment: edge.leg_id, gust_m_s: nanoToNumber(gust.value), ...attributeEvidence(edge.provenance, 'open_terrain'),
    } : undefined };
  }),

  fromEvents('cliff_camp',
    input => input.parkings.flatMap(parking => parking.day.known ? [{ parking, day: parking.day.value }] : []),
    ({ parking, day }) => ({ segment: parking.id, day }),
    ({ parking }) => parking.cliff_distance_m.known ? {
      matches: parking.cliff_distance_m.value < THRESH.cliffNano,
      evidence: { cliff_distance_m: nanoToNumber(parking.cliff_distance_m.value) },
    } : unknown,
    input => input.parkings.some(parking => !parking.day.known) || missingCategory(input, 'parkings')),

  fromEvents('permit_required', input => input.permit_hits, hit => ({ segment: hit.zone_id, day: hit.day }), (hit, input) => {
    const visit = hit.via === 'restricted_flag' && hit.seq !== null && input.edges.known
      ? input.edges.value[hit.seq] : undefined;
    return { matches: true, evidence: {
      permit_required: true, zone: hit.zone_id, ...attributeEvidence(visit?.provenance, 'restricted'),
    } };
  }, input => missingScenario(input, 'permit_zones')),

  fromEvents('sacred_site_rules', input => input.sacred_visits, visit => ({ segment: visit.node, day: visit.day }),
    (visit, _input, options) => {
      const evidence: Evidence = { place: visit.place_id ?? visit.node };
      if (visit.place_id && options.hasSacredRules?.(visit.place_id)) {
        evidence.rules_citation = kbCitation(visit.place_id, 'rules');
      }
      return { matches: true, evidence };
    }, input => missingScenario(input, 'sacred_points')),
];
