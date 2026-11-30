import { useMemo } from "react";
import type { AskKbPlace } from "@remiel/ai";
import {
  AlertTriangle, CircleHelp, Clock, Droplets, Fuel, MapPinned, Moon, Mountain,
  Landmark, ShieldCheck, Signal, Tent, Users, Waves, Wind, WifiOff,
} from "lucide-react";
import type { Language, TextKey, Translate, Values } from "../i18n/index.ts";
import { briefing } from "../domain/briefing.ts";
import type { Driver, Satisfied, UnknownData } from "../domain/briefing.ts";
import type { PlaceChoice } from "../domain/places.ts";
import type { CoverageStretch, NearPlace } from "../domain/route-facts.ts";
import { formatTripTime, hazardLabel, levelLabels, readNodes } from "../domain/trip.ts";
import type { Assessment, FactorRef, TripInput, WhatIf } from "../domain/trip.ts";
import type { IconType } from "../ui.tsx";
import { EmptyState, Item, Notice, SectionTitle, Tag } from "../ui.tsx";

const hazardIcons: Record<string, IconType> = {
  fuel_gap: Fuel, after_sunset: Moon, sor_wet: Waves, vehicle_mismatch: Mountain, heat_water: Droplets,
  long_drive: Clock, wind_dust: Wind, cliff_camp: Tent, single_vehicle_offroad: Users,
  no_coverage_long: WifiOff, permit_required: ShieldCheck, sacred_site_rules: Landmark,
};
const satisfiedIcons: Record<Satisfied["code"], IconType> = {
  water: Droplets, four_wd: Mountain, convoy: Users, fuel: Fuel, daylight: Clock, drive_time: Clock, weather_calm: Wind,
};
const unknownKeys: Record<UnknownData["key"], TextKey> = {
  requires_4wd: "attr_requires_4wd", sor: "attr_sor", restricted: "attr_restricted", offroad: "attr_offroad",
  no_coverage: "attr_no_coverage", surface: "attr_surface",
};

export function duration(t: Translate, minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return t("unknown");
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  return hours ? t("hoursMinutes", { h: hours, m: total % 60 }) : t("minutes", { value: total });
}

const clock = (value: unknown) => typeof value === "string" ? formatTripTime(value).slice(11) || formatTripTime(value) : "";

export function RiskScreen({ t, language, result, input, stale, places, kbPlaces, comparison, busy, clearComparison, apply,
  searchRoutes, openMap, openTrip, editPlan, developer, labels, weatherNote, observedNote }: {
  t: Translate; language: Language; result: Assessment | null; input: TripInput | null; stale: boolean;
  places: readonly PlaceChoice[]; kbPlaces: readonly AskKbPlace[]; comparison: Assessment | null; busy: boolean;
  clearComparison: () => void; apply: (candidate: WhatIf) => void; searchRoutes: () => void;
  openMap: () => void; openTrip: () => void; editPlan: () => void; developer: boolean;
  /** Display names of the plan's endpoints ("My location" for GPS). */
  labels: { from: string; to: string };
  /** Where the weather in this assessment comes from; null when nothing filled it in. */
  weatherNote?: string | null;
  /** Set when roads measured by this phone replaced the modelled coverage. */
  observedNote?: string | null;
}) {
  const brief = useMemo(() => result && input ? briefing(result, input) : null, [result, input]);
  if (!result || !brief || !input) {
    return <EmptyState icon={MapPinned} title={t("riskEmpty")}>
      <p>{t("riskEmptyDetail")}</p>
      <button type="button" className="primary" onClick={editPlan}>{t("plannerTitle")}</button>
    </EmptyState>;
  }

  const kbName = (id: string) => {
    const place = kbPlaces.find(entry => entry.id === id);
    return place?.names?.[language] || place?.names?.ru || id;
  };
  const nodeName = (node: string) => places.find(place => place.node === node)?.name ?? null;
  const nodes = readNodes(input.days[0]?.nodes);
  const routeFrom = labels.from || (nodeName(nodes[0] ?? "") ?? t("startPoint"));
  const routeTo = labels.to || (nodeName(nodes.at(-1) ?? "") ?? t("destination"));
  const segmentName = (segment: string) => {
    if (/^day-\d+$/.test(segment)) return t("dayN", { day: segment.slice(4) });
    const named = nodeName(segment);
    if (named) return named;
    const parts = segment.split("-");
    if (parts.length === 2) {
      const [a, b] = parts.map(part => nodeName(part!));
      if (a || b) return `${a ?? t("roadPoint")} → ${b ?? t("roadPoint")}`;
    }
    return segment;
  };
  const near = (place: NearPlace | null) => !place ? t("roadPoint")
    : place.km <= 10 ? kbName(place.placeId) : t("nearPlace", { name: kbName(place.placeId), km: place.km });
  const hazardName = (code: string) => {
    const key = hazardLabel(code);
    return key ? t(key) : code;
  };
  const refs = (list: FactorRef[]) => list.map(item => hazardName(item.code)).join(", ");

  const evidenceValues = (driver: Driver): Values => {
    const ev = driver.evidence;
    const number = (key: string) => typeof ev[key] === "number" ? ev[key] as number : "?";
    return {
      distance: number("distance_km"), range: number("available_range_km"), arrival: clock(ev.arrival_at),
      sunset: clock(ev.sunset_at), rain: number("rain_72h_mm"), temp: number("temp_c"), water: number("water_l_per_person_day"),
      time: duration(t, typeof ev.drive_min === "number" ? ev.drive_min : null), gust: number("gust_m_s"),
      cliff: number("cliff_distance_m"), drive: typeof ev.drive === "string" ? ev.drive : t("unknown"),
      place: typeof ev.place === "string" ? ev.place : segmentName(driver.segment),
      zone: typeof ev.zone === "string" ? ev.zone : segmentName(driver.segment),
    };
  };
  const statusTag = (driver: Driver) => {
    const status = Object.entries(driver.evidence).find(([key]) => key.endsWith("_status"))?.[1];
    return status === "inferred" ? <Tag tone="inferred">{t("statusInferred")}</Tag>
      : status === "unknown" ? <Tag tone="unknown">{t("statusUnknown")}</Tag> : null;
  };

  const stretches = result.facts?.coverageStretches ?? [];
  let stretchIndex = 0;
  const coverageItem = (driver: Driver, stretch: CoverageStretch | undefined) => {
    const values = {
      km: stretch?.km ?? evidenceValues(driver).distance ?? "?", time: duration(t, stretch?.driveMin ?? (typeof driver.evidence.drive_min === "number" ? driver.evidence.drive_min : null)),
      from: near(stretch?.fromPlace ?? null), to: near(stretch?.toPlace ?? null),
    };
    const inferred = stretch?.status === "inferred" || driver.evidence.no_coverage_status === "inferred";
    return <Item key={`${driver.code}-${driver.segment}-${driver.day}`} kind="preparation" icon={WifiOff}
      data={{ "data-hazard": driver.code, "data-kind": "preparation" }}
      title={t("prep_no_coverage_title", values)}
      meta={inferred ? <Tag tone="inferred">{t("coverageModelTag")}</Tag> : undefined}>
      <p>{t("prep_no_coverage_detail")}</p>
      <div className="action-row">
        <button type="button" className="secondary" onClick={openTrip}>{t("startCheckIn")}</button>
      </div>
    </Item>;
  };

  const why = brief.reason === "green" ? t("why_green")
    : brief.reason === "insufficient" ? t("why_insufficient", { count: result.missingFields.length })
      : brief.reason === "preparationOnly" ? t("why_preparation", { items: brief.preparation.map(item => hazardName(item.code)).join(", ") })
        : t("why_hazards", { items: [...new Set(brief.hazards.map(item => hazardName(item.code)))].join(", ") })
          + (brief.preparation.length ? ` ${t("why_andPreparation", { count: brief.preparation.length })}` : "");

  const satisfiedText = (item: Satisfied) => {
    const v = item.values;
    switch (item.code) {
      case "water": return t("ok_water", { water: v.water!, people: v.people!, perDay: v.perDay!, limit: v.limit! });
      case "four_wd": return t("ok_four_wd", { drive: v.drive! });
      case "convoy": return t("ok_convoy", { vehicles: v.vehicles! });
      case "fuel": return t("ok_fuel", { longest: v.longest! });
      case "daylight": return t("ok_daylight", { arrival: clock(v.arrival), sunset: clock(v.sunset) });
      case "drive_time": return t("ok_drive_time", { time: duration(t, Number(v.minutes)), limit: v.limit! });
      case "weather_calm": return t("ok_weather", { gust: v.gust!, rain: v.rain!, temp: v.temp! });
    }
  };

  function changeSummary(candidate: WhatIf): string[] {
    const { change } = candidate;
    return [
      change.fuelFraction !== undefined && t("counterFuel", { value: Math.round(change.fuelFraction * 10_000) / 100 }),
      change.waterLiters !== undefined && t("counterWater", { value: change.waterLiters }),
      change.departEarlierMinutes !== undefined && t("counterEarly", { value: change.departEarlierMinutes }),
      change.vehicles !== undefined && t("counterVehicles", { value: change.vehicles }),
      change.routeId !== undefined && t("counterRoute", { distance: candidate.distanceKm ?? t("unknown") }),
    ].filter((line): line is string => Boolean(line));
  }

  return <div className="stack-lg">
    {stale && <Notice warn>{t("riskRefresh")}</Notice>}
    <section className="level-hero" data-level={result.level} aria-live="polite">
      <span className="level-name"><span className="level-light" aria-hidden="true" />{t(levelLabels[result.level])}</span>
      <p className="level-why" data-why={brief.reason}>{why}</p>
      <span className="level-code">{routeFrom} → {routeTo} · {result.tripId}</span>
    </section>

    <div className="trip-stats">
      <div className="stat"><small>{t("distance")}</small><strong>{result.distanceKm === null ? t("unknown") : t("km", { value: result.distanceKm })}</strong></div>
      <div className="stat"><small>{t("driveTime")}</small><strong>{duration(t, result.driveMin)}</strong></div>
      <div className="stat"><small>{t("arrival")}</small><strong>{clock(result.arrival) || t("unknown")}</strong></div>
    </div>
    {weatherNote && <p className="small muted" data-weather-note>{t("weatherUsed", { source: weatherNote })}</p>}
    {observedNote && <p className="small muted" data-observed-note>{observedNote}</p>}
    <div className="action-row">
      <button type="button" className="secondary" onClick={openMap}>{t("openMap")}</button>
      {result.level !== "insufficient_data" && <button type="button" className="secondary" onClick={editPlan}>{t("editPlan")}</button>}
    </div>
    {comparison && <div className="comparison">
      <strong>{t("compare", { before: t(levelLabels[comparison.level]), after: t(levelLabels[result.level]) })}</strong>
      <button type="button" className="text-button" onClick={clearComparison}>{t("resetCompare")}</button>
    </div>}
    {result.routeId && <p className="muted">{t("routeAlternativeShown")}</p>}

    {result.level === "insufficient_data" && <section>
      <SectionTitle>{t("missingFields")}</SectionTitle>
      <div className="missing-list">{result.missingFields.map(field => {
        const key = missingKey(field);
        return <span key={field} data-missing-field={field}><Tag tone="unknown">{key ? t(key) : <code>{field}</code>}</Tag></span>;
      })}</div>
      <button type="button" className="primary wide" onClick={editPlan}>{t("editPlan")}</button>
    </section>}

    {brief.hazards.length > 0 && <section>
      <SectionTitle>{t("hazardsTitle")}</SectionTitle>
      <ul className="item-list">{brief.hazards.map(driver => <Item key={`${driver.code}-${driver.segment}-${driver.day}`} kind="hazard"
        icon={hazardIcons[driver.code] ?? AlertTriangle} data={{ "data-hazard": driver.code, "data-kind": "hazard" }}
        title={hazardName(driver.code)} meta={<><Tag>{segmentName(driver.segment)}</Tag>{statusTag(driver)}</>}>
        <p>{t(detailKey(driver.code), evidenceValues(driver))}</p>
      </Item>)}</ul>
    </section>}

    {brief.preparation.length > 0 && <section>
      <SectionTitle>{t("preparationTitle")}</SectionTitle>
      <ul className="item-list">{brief.preparation.map(driver => driver.code === "no_coverage_long"
        ? coverageItem(driver, stretches[stretchIndex++])
        : <Item key={`${driver.code}-${driver.segment}-${driver.day}`} kind="preparation" icon={hazardIcons[driver.code] ?? Signal}
          data={{ "data-hazard": driver.code, "data-kind": "preparation" }} title={hazardName(driver.code)}
          meta={<><Tag>{segmentName(driver.segment)}</Tag>{statusTag(driver)}</>}>
          <p>{t(detailKey(driver.code), evidenceValues(driver))}</p>
        </Item>)}</ul>
    </section>}

    {result.mitigations.length > 0 && <section>
      <SectionTitle>{t("mitigation")}</SectionTitle>
      <ul className="item-list measures">{result.mitigations.map(measure => <Item key={`${measure.code}-${measure.segment ?? ""}`}
        kind="action" icon={ShieldCheck} title={<span lang={language}>{measure.text[language]}</span>}
        meta={measure.status[language] !== "human_reviewed" ? <Tag>{t(measure.status[language] === "needs_review" ? "needsReview" : "translation")}</Tag> : undefined} />)}</ul>
    </section>}

    {brief.satisfied.length > 0 && <section>
      <SectionTitle>{t("satisfiedTitle")}</SectionTitle>
      <ul className="item-list">{brief.satisfied.map(item => <Item key={item.code} kind="ok" icon={satisfiedIcons[item.code]}
        data={{ "data-satisfied": item.code }} title={satisfiedText(item)} />)}</ul>
    </section>}

    {brief.unknowns.length > 0 && <section>
      <SectionTitle>{t("unknownTitle")}</SectionTitle>
      <ul className="item-list">{brief.unknowns.map(item => <Item key={`${item.key}-${item.status}`} kind="unknown" icon={CircleHelp}
        data={{ "data-unknown": item.key }}
        title={t(item.status === "unknown" ? "unknownKm" : "inferredKm", { what: t(unknownKeys[item.key]), km: item.km })}
        meta={<Tag tone={item.status === "unknown" ? "unknown" : "inferred"}>{t(item.status === "unknown" ? "statusUnknown" : "statusInferred")}</Tag>}>
        {item.source && <p className="small">{t("sourceIs", { source: item.source })}</p>}
      </Item>)}</ul>
    </section>}

    <section>
      <SectionTitle>{t("whatIf")}</SectionTitle>
      {!result.routeSearch && result.level !== "insufficient_data" && <>
        <p className="muted">{t("routeSearchNote")}</p>
        <button type="button" className="secondary wide" disabled={busy || stale} data-route-search onClick={searchRoutes}>
          {t(busy ? "assessing" : "routeSearch")}
        </button>
      </>}
      {!result.candidates.length && <p className="muted">{t(result.level === "insufficient_data" ? "whatIfInsufficient" : "whatIfNone")}</p>}
      <div className="stack">{result.candidates.map(candidate => <div className="what-if" key={candidate.id} data-what-if>
        <ul>{changeSummary(candidate).map(line => <li key={line}>{line}</li>)}</ul>
        {candidate.departures.map(shift => <p key={shift.day} className={shift.otherDate ? "other-date" : ""} data-departure>
          <strong>{t("newDeparture", { day: shift.day, to: formatTripTime(shift.to) })}</strong>
          <small>{t("wasDeparture", { from: formatTripTime(shift.from) })}</small>
        </p>)}
        <strong>{t("becomes", { level: t(levelLabels[candidate.level]) })}</strong>
        {candidate.resolved.length > 0 && <small>{t("resolves", { list: refs(candidate.resolved) })}</small>}
        {candidate.introduced.length > 0 && <small>{t("introduces", { list: refs(candidate.introduced) })}</small>}
        {candidate.coverageEstimate && <small>{t("estimatedRoute")}</small>}
        <button type="button" className="secondary" disabled={busy || stale} onClick={() => apply(candidate)}>{t("applyChange")}</button>
      </div>)}</div>
    </section>

    <details className="form-details card">
      <summary>{t("assessmentRecord")}</summary>
      <p className="summary" lang={language} data-summary>{result.summaries[language]}</p>
      {language !== "en" && <span className="translation-mark" data-status="machine_translated">{t("translation")}</span>}
      <p className="muted">{t("dataDate")}: {result.dataDate ?? t("dateNotStated")} · {t("conditionsNote")}</p>
      {result.warnings.length > 0 && <ul>{result.warnings.map((warning, index) => <li key={index}><code>{warning}</code></li>)}</ul>}
      {developer && <pre className="record-line" data-record>{result.recordJsonl}</pre>}
    </details>
  </div>;
}

function detailKey(code: string): TextKey {
  const known = ["fuel_gap", "after_sunset", "sor_wet", "vehicle_mismatch", "heat_water", "long_drive", "wind_dust", "cliff_camp",
    "single_vehicle_offroad", "permit_required", "sacred_site_rules", "no_coverage_long"];
  return (known.includes(code) ? `detail_${code}` : "detail_other") as TextKey;
}

function missingKey(field: string): TextKey | null {
  const map: Record<string, TextKey> = {
    "weather.temp_c": "temperature", "weather.gust_m_s": "gust", "weather.rain_72h_mm": "rain", water_l: "water", people: "people",
    vehicles: "vehicles", "vehicle.drive": "drive", "vehicle.full_range_km": "fullRange", "vehicle.fuel_fraction": "fuelPercent",
  };
  const key = map[field] ?? Object.entries(map).find(([path]) => field.endsWith(path))?.[1];
  return key ?? null;
}
