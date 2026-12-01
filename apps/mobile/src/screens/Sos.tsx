import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Copy, LocateFixed, MessageSquareText } from "lucide-react";
import type { TextKey, Translate } from "../i18n/index.ts";
import { formatTripTime, readNodes } from "../domain/trip.ts";
import type { TripInput } from "../domain/trip.ts";
import type { PlaceChoice } from "../domain/places.ts";
import { prepareSos, readSos, sosStorageKey } from "../domain/sos.ts";
import type { SosDraft } from "../domain/sos.ts";
import type { MobileServices } from "../services.ts";
import { DataList, Field, Icon, Notice } from "../ui.tsx";

const sosFields = {
  people: "people", vehicle: "vehicleDetails", water_l: "waterRemaining", description: "incident",
} as const;

function storedSos() {
  try {
    return readSos(window.localStorage);
  } catch {
    return readSos({ getItem: () => null });
  }
}

export function Sos({ t, trip, places, services }: { t: Translate; trip: TripInput | null; places: readonly PlaceChoice[]; services: MobileServices }) {
  const [sos, setSos] = useState(storedSos);
  const [notice, setNotice] = useState<{ key: TextKey; error?: boolean } | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  const [opening, setOpening] = useState(false);
  const { draft, prepared } = sos;
  const name = (node: string) => places.find(place => place.node === node)?.name ?? node;
  const route = (trip?.days ?? []).map(day => readNodes(day.nodes).map(name).join(" → ")).filter(Boolean).join(" / ");

  useEffect(() => {
    try {
      window.localStorage.setItem(sosStorageKey, JSON.stringify({ draft, prepared: Boolean(prepared) }));
    } catch {
      setStorageFailed(true);
    }
  }, [draft, prepared]);

  function edit(key: keyof SosDraft, value: string) {
    setSos(current => ({ draft: { ...current.draft, [key]: value } }));
    setNotice(null);
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = prepareSos(draft);
    setSos({ draft, prepared: next });
    setNotice(next ? null : { key: "sosInvalid", error: true });
  }

  function locate() {
    if (!navigator.geolocation) {
      setNotice({ key: "gpsUnavailable", error: true });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(location => {
      setSos(current => ({ draft: {
        ...current.draft, latitude: String(Math.round(location.coords.latitude * 1e5) / 1e5),
        longitude: String(Math.round(location.coords.longitude * 1e5) / 1e5),
      } }));
      setLocating(false);
      setNotice({ key: "gpsUsed" });
    }, () => {
      setLocating(false);
      setNotice({ key: "gpsUnavailable", error: true });
    }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 });
  }

  async function copy() {
    if (!prepared) return;
    try {
      await navigator.clipboard.writeText(prepared.body);
      setNotice({ key: "copied" });
    } catch {
      setNotice({ key: "copyFailed", error: true });
    }
  }

  async function handoff() {
    if (!prepared || opening) return;
    setOpening(true);
    try {
      const opened = await services.composeSms(prepared.body);
      setNotice(opened ? { key: "smsHandoff" } : { key: "smsUnavailable", error: true });
    } catch {
      setNotice({ key: "smsUnavailable", error: true });
    } finally {
      setOpening(false);
    }
  }

  return <div className="stack-lg">
    <p className="muted">{t("sosIntro")}</p>
    {prepared && <section className="card stack" aria-live="polite">
      <h2>{t("prepared")}</h2>
      <output className="sos-body" lang="en">{prepared.body}</output>
      <p className="muted">{t("asciiCount", { count: prepared.body.length })}</p>
      {prepared.missing.length > 0 && <Notice warn>{t("sosMissing", {
        fields: prepared.missing.map(field => t(sosFields[field as keyof typeof sosFields] ?? "unknown")).join(", "),
      })}</Notice>}
      {prepared.truncated.length > 0 && <Notice warn>{t("sosTruncated", {
        fields: prepared.truncated.map(field => t(sosFields[field as keyof typeof sosFields] ?? "unknown")).join(", "),
      })}</Notice>}
      {/* ТЗ §4.10: the route and the check-in time stay on screen for a manual handoff, next to the message. */}
      <DataList rows={[
        [t("mapRoute"), route || t("noRoute")],
        [t("returnTime"), prepared.returnAt ? formatTripTime(prepared.returnAt) : t("unknown")],
      ]} />
      <div className="action-row">
        <button className="primary btn-danger btn-lg" type="button" disabled={opening} onClick={() => void handoff()}><Icon icon={MessageSquareText} />{t("openSms")}</button>
        <button className="secondary" type="button" onClick={() => void copy()}><Icon icon={Copy} />{t("copy")}</button>
      </div>
      <p className="small muted">{t("sosNeverSends")}</p>
    </section>}
    {notice && <Notice error={notice.error}>{t(notice.key)}</Notice>}
    {storageFailed && <Notice error>{t("storageFailed")}</Notice>}

    <form className="card" onSubmit={prepare}>
      <fieldset>
        <legend>{t("location")}</legend>
        <button className="secondary wide" type="button" disabled={locating} onClick={locate}><Icon icon={LocateFixed} />{t(locating ? "gpsLocating" : "gps")}</button>
        <div className="fields-grid">
          <Field label={t("latitude")} required type="number" min="-90" max="90" step="any" inputMode="decimal" value={draft.latitude} onChange={event => edit("latitude", event.target.value)} />
          <Field label={t("longitude")} required type="number" min="-180" max="180" step="any" inputMode="decimal" value={draft.longitude} onChange={event => edit("longitude", event.target.value)} />
        </div>
      </fieldset>
      <div className="fields-grid">
        <Field label={t("people")} type="number" min="1" step="1" inputMode="numeric" value={draft.people} onChange={event => edit("people", event.target.value)} />
        <Field label={t("waterRemaining")} type="number" min="0" step="any" inputMode="decimal" value={draft.water} onChange={event => edit("water", event.target.value)} />
      </div>
      <Field label={t("vehicleDetails")} maxLength={120} value={draft.vehicle} onChange={event => edit("vehicle", event.target.value)} />
      <label className="field"><span>{t("incident")}</span><textarea rows={3} maxLength={500} value={draft.incident} onChange={event => edit("incident", event.target.value)} /></label>
      <Field label={t("returnTime")} type="datetime-local" value={draft.returnTime} onChange={event => edit("returnTime", event.target.value)} />
      <DataList rows={[
        [t("mapRoute"), route || t("noRoute")],
        [t("returnTime"), (prepared?.returnAt ? formatTripTime(prepared.returnAt) : draft.returnTime.replace("T", " ")) || t("unknown")],
      ]} />
      <button className="primary btn-danger btn-lg wide" type="submit">{t("prepare")}</button>
    </form>
  </div>;
}
