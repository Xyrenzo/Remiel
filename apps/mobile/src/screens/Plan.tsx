import { useMemo, useState } from "react";
import type { ComponentProps } from "react";
import {
  ArrowDownUp, ArrowRight, Crosshair, LocateFixed, Search,
} from "lucide-react";
import type { Language, Translate } from "../i18n/index.ts";
import { findPlaces } from "../domain/places.ts";
import type { PlaceChoice } from "../domain/places.ts";
import { planMissing } from "../domain/plan.ts";
import type { Endpoint, Plan } from "../domain/plan.ts";
import { kbCategory } from "../domain/poi.ts";
import { levelLabels } from "../domain/trip.ts";
import type { Assessment } from "../domain/trip.ts";
import type { VehicleProfileForm } from "../domain/vehicle-profile.ts";
import type { VehicleFrame } from "../domain/vehicle-session.ts";
import type { GpsState, RegionState } from "../App.tsx";
import { Field, Icon, Notice, PoiBadge, Progress, Segmented, SectionTitle, Sheet, Stepper } from "../ui.tsx";
import { VehicleAdviceView } from "./VehicleAdviceView.tsx";
import { WeatherCard } from "./WeatherCard.tsx";

export function endpointName(t: Translate, endpoint: Endpoint | null, places: readonly PlaceChoice[]): string {
  if (!endpoint) return "";
  if (endpoint.kind === "gps") return t("myLocation");
  if (endpoint.kind === "place") return places.find(place => place.id === endpoint.id)?.name ?? endpoint.id;
  return places.find(place => place.node === endpoint.node)?.name ?? t("roadNode", { node: endpoint.node });
}

function PlaceSheet({ t, places, title, allowGps, gps, onGps, choose, close, current }: {
  t: Translate; places: readonly PlaceChoice[]; title: string; allowGps: boolean; gps: GpsState;
  onGps: () => void; choose: (place: PlaceChoice) => void; close: () => void; current: Endpoint | null;
}) {
  const [query, setQuery] = useState("");
  const { places: found, didYouMean } = useMemo(() => findPlaces(places, query, 60), [places, query]);
  return <Sheet title={title} onClose={close} closeLabel={t("close")} head={<label className="search-box">
    <Icon icon={Search} />
    <input type="search" value={query} placeholder={t("placeSearch")} aria-label={t("placeSearch")}
      onChange={event => setQuery(event.target.value)} autoComplete="off" />
  </label>}>
    {didYouMean && <p className="muted" role="status" data-did-you-mean={didYouMean.id}>
      {t("placeDidYouMean", { name: didYouMean.name })}
    </p>}
    <ul className="list">
      {allowGps && <li><button type="button" className={`list-row${current?.kind === "gps" ? " current" : ""}`}
        onClick={() => { onGps(); close(); }}>
        <span className="poi-badge" style={{ background: "var(--you)" }}><Icon icon={LocateFixed} /></span>
        <span><strong>{t("myLocation")}</strong><small>{t(gps.phase === "locating" ? "gpsLocating" : "myLocationHint")}</small></span>
        <span />
      </button></li>}
      {found.map(place => <li key={place.id}><button type="button" data-place={place.id}
        className={`list-row${current?.kind === "place" && current.id === place.id ? " current" : ""}`}
        onClick={() => { choose(place); close(); }}>
        <PoiBadge category={kbCategory(place.type)} />
        <span><strong>{place.name}</strong><small>{t(place.group)}{place.snapM !== null && place.snapM > 300
          ? ` · ${t("roadPointAway", { value: place.snapM >= 1000 ? `${Math.round(place.snapM / 100) / 10} km` : `${place.snapM} m` })}` : ""}</small></span>
        <span />
      </button></li>)}
    </ul>
    {!found.length && <p className="muted">{t(places.length ? "placeNoMatch" : "placesLoading")}</p>}
  </Sheet>;
}

export function PlanScreen({ t, language, plan, changePlan, places, region, gps, locate, imported, busy, failure, result,
  assess, openRisk, vehicle, vehicleProfile, tripRangeKm, openVehicle, weather }: {
  t: Translate; language: Language; plan: Plan; changePlan: (next: Plan) => void; places: readonly PlaceChoice[];
  region: RegionState; gps: GpsState; locate: () => void; imported: boolean; busy: boolean; failure: string | null;
  result: Assessment | null; assess: () => void; openRisk: () => void;
  vehicle: VehicleFrame; vehicleProfile: VehicleProfileForm; tripRangeKm: number | null; openVehicle: () => void;
  weather: Omit<ComponentProps<typeof WeatherCard>, "t" | "missing">;
}) {
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const edit = <K extends keyof Plan>(key: K, value: Plan[K]) => changePlan({ ...plan, [key]: value });
  const missing = new Set(planMissing({ ...plan, ...weather.effective.values }));
  const ready = region.phase === "ready";
  const minus = t("decrease");
  const plus = t("increase");
  const fromName = endpointName(t, plan.from, places);
  const toName = endpointName(t, plan.to, places);
  const placeEndpoint = (place: PlaceChoice): Endpoint => ({ kind: "place", id: place.id, node: place.node });
  const people = Number(plan.people);
  const water = Number(plan.water);
  const perPerson = people > 0 && plan.water.trim() && Number.isFinite(water) ? Math.round(water / people * 10) / 10 : null;

  return <div className="stack-lg" lang={language}>
    {region.phase === "loading" && <div className="card stack" role="status">
      <strong>{t("regionLoading")}</strong>
      <Progress label={t("regionLoading")} />
      <p className="muted">{t("regionLoadingDetail")}</p>
    </div>}
    {region.phase === "failed" && <Notice error>{t("regionFailed")} <code>{region.message}</code></Notice>}
    {imported && <Notice warn>{t("importedTripActive")}</Notice>}

    <section className="card route-card" aria-label={t("routeTitle")}>
      <div className="route-stop">
        <span className="route-dot" aria-hidden="true" />
        <button type="button" className="route-pick" disabled={!ready} onClick={() => setPicking("from")} data-endpoint="from">
          <small>{t("placeFrom")}</small>
          {plan.from ? <strong>{fromName}</strong> : <strong className="placeholder">{t(gps.phase === "locating" ? "gpsLocating" : "placeFromChoose")}</strong>}
          {plan.from?.kind === "gps" && <em>{t("gpsSnapped", { km: plan.from.km, accuracy: plan.from.accuracyM ?? "?" })}</em>}
        </button>
        <button type="button" className="icon-button" aria-label={t("useMyLocation")} disabled={!ready || gps.phase === "locating"} onClick={locate}>
          <Icon icon={Crosshair} />
        </button>
      </div>
      <div className="route-stop">
        <span className="route-dot to" aria-hidden="true" />
        <button type="button" className="route-pick" disabled={!ready} onClick={() => setPicking("to")} data-endpoint="to">
          <small>{t("placeTo")}</small>
          {plan.to ? <strong>{toName}</strong> : <strong className="placeholder">{t("placeToChoose")}</strong>}
        </button>
        <button type="button" className="icon-button" aria-label={t("swapEnds")} disabled={!plan.from || !plan.to}
          onClick={() => changePlan({ ...plan, from: plan.to, to: plan.from })}><Icon icon={ArrowDownUp} /></button>
      </div>
    </section>
    {gps.phase === "denied" && <Notice warn>{t("gpsDenied")}</Notice>}
    {gps.phase === "unavailable" && <Notice warn>{t("gpsUnavailable")}</Notice>}
    {gps.phase === "far" && <Notice warn>{t("gpsFar")}</Notice>}

    <section className="card">
      <SectionTitle>{t("when")}</SectionTitle>
      <Field label={t("depart")} type="datetime-local" value={plan.departure} missing={missing.has("departure")}
        onChange={event => edit("departure", event.target.value)} />
    </section>

    <section className="card">
      <SectionTitle>{t("vehicleSection")}</SectionTitle>
      <div className="field" data-missing={missing.has("drive") ? "true" : undefined}>
        <span>{t("drive")}</span>
        <Segmented label={t("drive")} value={plan.drive === "2WD" || plan.drive === "4WD" ? plan.drive : ""}
          options={[{ value: "2WD", label: t("drive2wd") }, { value: "4WD", label: t("drive4wd") }]}
          onChange={value => edit("drive", value)} />
      </div>
      <div className="grid-2">
        <Stepper label={t("fullRange")} value={plan.fullRange} step={50} decrease={minus} increase={plus}
          onChange={value => edit("fullRange", value)} missing={missing.has("fullRange")} />
        <Stepper label={t("fuelPercent")} value={plan.fuelPercent} step={10} max={100} decrease={minus} increase={plus}
          onChange={value => edit("fuelPercent", value)} missing={missing.has("fuelPercent")} />
        <Stepper label={t("vehicles")} value={plan.vehicles} min={1} decrease={minus} increase={plus}
          onChange={value => edit("vehicles", value)} missing={missing.has("vehicles")} />
      </div>
    </section>

    <section className="card">
      <SectionTitle>{t("partySection")}</SectionTitle>
      <div className="grid-2">
        <Stepper label={t("people")} value={plan.people} min={1} decrease={minus} increase={plus}
          onChange={value => edit("people", value)} missing={missing.has("people")} />
        <Stepper label={t("water")} value={plan.water} step={5} decrease={minus} increase={plus}
          onChange={value => edit("water", value)} missing={missing.has("water")}
          hint={perPerson === null ? undefined : t("waterPerPerson", { value: perPerson })} />
      </div>
    </section>

    <WeatherCard t={t} missing={missing} {...weather} />

    {vehicle.sample && <section className="card">
      <SectionTitle>{t("vehicleAdviceTitle")}</SectionTitle>
      <VehicleAdviceView t={t} frame={vehicle} profile={vehicleProfile} tripRangeKm={tripRangeKm}
        nextFuelKm={result?.nextFuelKm ?? null} nowMs={Date.now()} />
      <button type="button" className="secondary wide" onClick={openVehicle}>{t("openVehicle")}</button>
    </section>}

    <div className="stack">
      {failure && <Notice error>{t("assessmentError")} <code>{failure}</code></Notice>}
      {result && <button type="button" className="secondary wide" onClick={openRisk} data-open-risk>
        {t("lastAssessment", { level: t(levelLabels[result.level]) })}<Icon icon={ArrowRight} />
      </button>}
      <button type="button" className="primary btn-lg wide" disabled={!ready || busy || weather.weather.loading || !plan.from || !plan.to} onClick={assess} data-assess>
        {t(busy ? "assessing" : weather.weather.loading ? "weatherLoading" : "assess")}
      </button>
    </div>

    {picking && <PlaceSheet t={t} places={places} title={t(picking === "from" ? "placeFrom" : "placeTo")} allowGps={picking === "from"}
      gps={gps} onGps={locate} current={picking === "from" ? plan.from : plan.to}
      close={() => setPicking(null)} choose={place => edit(picking, placeEndpoint(place))} />}
  </div>;
}
