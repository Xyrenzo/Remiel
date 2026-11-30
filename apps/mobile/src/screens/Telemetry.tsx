import { useState } from "react";
import type { Translate } from "../i18n/index.ts";
import { atUtcPlus5, formatTripTime } from "../domain/trip.ts";
import { networkReplay, signalSummary } from "../domain/telemetry.ts";
import type { NetworkSample } from "../domain/telemetry.ts";
import type { MobileServices } from "../services.ts";
import { DataList, Notice, Panel } from "../ui.tsx";

export function Network({ t, services }: { t: Translate; services: MobileServices }) {
  const [replay, setReplay] = useState(false);
  const [index, setIndex] = useState(0);
  const [samples, setSamples] = useState<NetworkSample[]>([]);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const summary = signalSummary(replay ? networkReplay.slice(0, index + 1) : samples);
  const latest = summary.latest;
  const plan = summary.plan;

  async function refresh() {
    if (!services.readSignal || busy) return;
    setBusy(true);
    try {
      const sample = await services.readSignal();
      setMissing(!sample);
      if (sample) setSamples(previous => [...previous.slice(-29), sample]);
    } catch {
      setMissing(true);
    } finally {
      setBusy(false);
    }
  }

  function measurement(value: number | null | undefined, unit: string) {
    return value == null ? t("unknown") : `${Math.round(value)} ${unit}`;
  }

  return <>
    <p className="muted">{t("networkIntro")}</p>
    <div className="stack">
      <Panel title={t("signal")}>
        <div className="segmented" role="group" aria-label={t("provider")}>
          <button type="button" aria-pressed={!replay} onClick={() => setReplay(false)}>{t("device")}</button>
          <button type="button" aria-pressed={replay} onClick={() => setReplay(true)}>{t("replay")}</button>
        </div>
        {replay ? <>
          <p className="muted">{t("replayData")}</p>
          <p className="muted">{t("sample", { position: index + 1, total: networkReplay.length })}</p>
          <button type="button" className="secondary" onClick={() => setIndex((index + 1) % networkReplay.length)}>{t("nextSample")}</button>
        </> : <>
          {(missing || latest?.rsrp == null) && <Notice>{t("deviceSignalMissing")}</Notice>}
          <button type="button" className="secondary" disabled={busy} onClick={() => void refresh()}>{t(busy ? "refreshing" : "refresh")}</button>
        </>}
        <DataList rows={[
          ["RSRP", measurement(latest?.rsrp, "dBm")],
          ["RSRQ", measurement(latest?.rsrq, "dB")],
          ["SINR", measurement(latest?.sinr, "dB")],
          [t("sampleTimestamp"), latest ? formatTripTime(atUtcPlus5(latest.t)) : t("unknown")],
        ]} />
      </Panel>
      <Panel title={t("trend")}>
        <output className="metric">{summary.trend ? t(trendKeys[summary.trend]) : t("unknown")}</output>
        <p className="muted">EWMA RSRP: {measurement(summary.ewma, "dBm")}</p>
        <h2>{t("syncPlan")}</h2>
        <p data-sync={plan?.connectivity ?? "unknown"}>{plan ? t(planKeys[plan.connectivity], {
          ping: plan.ping_period_ms / 1_000, sample: plan.sample_period_ms / 1_000,
        }) : t("sync_unknown")}</p>
        {!!plan?.checkpoint_reasons.length && <>
          <h3>{t("checkpointReasons")}</h3>
          <ul>{plan.checkpoint_reasons.map(reason => <li key={reason}>{t(reasonKeys[reason])}</li>)}</ul>
        </>}
      </Panel>
    </div>
  </>;
}

const trendKeys = { falling: "trend_falling", rising: "trend_rising", stable: "trend_stable" } as const;
const planKeys = { ONLINE: "sync_online", DEGRADED: "sync_degraded", OFFLINE: "sync_offline" } as const;
const reasonKeys = {
  coverage: "reason_coverage", weak_signal: "reason_weak_signal",
  falling_signal: "reason_falling_signal", sync_failed: "reason_sync_failed",
} as const;
