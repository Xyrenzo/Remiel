import { useRef, useState } from "react";
import type { TextKey, Translate } from "../i18n/index.ts";
import type { AppSettings } from "../domain/settings.ts";
import { parseTrip } from "../domain/trip.ts";
import type { Assessment, TripInput } from "../domain/trip.ts";
import type { MobileServices } from "../services.ts";
import { Notice, SectionTitle } from "../ui.tsx";
import { Network } from "./Telemetry.tsx";

/** Hidden tools for testing: simulators, replays, file imports and raw records. Never the default experience. */
export function Developer({ t, services, settings, change, result, input, importTrip, loadGraph, reloadRegion }: {
  t: Translate; services: MobileServices; settings: AppSettings; change: (next: Partial<AppSettings>) => void;
  result: Assessment | null; input: TripInput | null; importTrip: (trip: TripInput) => void;
  loadGraph: (source: string) => Promise<void>; reloadRegion: () => Promise<void>;
}) {
  const [message, setMessage] = useState<{ key: TextKey; error?: boolean; detail?: string } | null>(null);
  const tripFile = useRef<HTMLInputElement>(null);
  const graphFile = useRef<HTMLInputElement>(null);

  async function read(target: HTMLInputElement, apply: (text: string) => Promise<void> | void, ok: TextKey, bad: TextKey, limit: number) {
    const chosen = target.files?.[0];
    if (!chosen) return;
    try {
      if (chosen.size > limit) throw new Error("File is too large");
      await apply(await chosen.text());
      setMessage({ key: ok });
    } catch (error) {
      setMessage({ key: bad, error: true, detail: error instanceof Error ? error.message : "" });
    } finally {
      target.value = "";
    }
  }

  return <div className="stack-lg">
    <Notice warn>{t("developerWarning")}</Notice>
    {message && <Notice error={message.error}>{t(message.key)}{message.detail && <> <code>{message.detail}</code></>}</Notice>}

    <section className="card">
      <SectionTitle>{t("simulatorControl")}</SectionTitle>
      <label className="check-field">
        <input type="checkbox" checked={settings.inAppSimulator} onChange={event => change({ inAppSimulator: event.target.checked })} data-simulator-toggle />
        <span>{t("devInAppSimulator")}</span>
      </label>
    </section>

    <section className="card">
      <SectionTitle>{t("roadData")}</SectionTitle>
      <input ref={tripFile} className="visually-hidden" tabIndex={-1} type="file" accept=".json,.jsonl,application/json"
        aria-label={t("importTrip")} onChange={event => void read(event.currentTarget, text => importTrip(parseTrip(text)),
          "imported", "invalidTrip", 8 * 1024 * 1024)} />
      <input ref={graphFile} className="visually-hidden" tabIndex={-1} type="file" accept=".geojson,.json"
        aria-label={t("importGraph")} onChange={event => void read(event.currentTarget, loadGraph, "graphLoaded", "invalidGraph", 96 * 1024 * 1024)} />
      <div className="action-row">
        <button type="button" className="secondary" onClick={() => tripFile.current?.click()}>{t("importTrip")}</button>
        <button type="button" className="secondary" onClick={() => graphFile.current?.click()}>{t("importGraph")}</button>
        <button type="button" className="secondary" onClick={() => void reloadRegion()}>{t("regionBundledOption")}</button>
      </div>
    </section>

    <section className="card">
      <SectionTitle>{t("assessmentRecord")}</SectionTitle>
      {input && <pre className="record-line">{JSON.stringify(input)}</pre>}
      {result ? <pre className="record-line" data-record>{result.recordJsonl}</pre> : <p className="muted">{t("waitForRoute")}</p>}
    </section>

    <section>
      <SectionTitle>{t("networkTitle")}</SectionTitle>
      <Network t={t} services={services} />
    </section>

    <button type="button" className="secondary wide" onClick={() => change({ developer: false, inAppSimulator: false })}>{t("developerOff")}</button>
  </div>;
}
