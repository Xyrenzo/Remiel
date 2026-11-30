import { Trash2 } from "lucide-react";
import type { Translate } from "../i18n/index.ts";
import { atUtcPlus5, formatTripTime } from "../domain/trip.ts";
import type { SignalLogState } from "../useSignalLog.ts";
import { Icon, Notice, SectionTitle } from "../ui.tsx";

export function SignalCard({ t, log, recording, change, openMap }: {
  t: Translate; log: SignalLogState; recording: boolean; change: (next: boolean) => void; openMap: () => void;
}) {
  const summary = log.summary;
  const measured = summary !== null && summary.covered + summary.noSignal > 0;
  return <section className="card" data-signal-card>
    <SectionTitle>{t("signalTitle")}</SectionTitle>
    {log.supported ? <label className="check-field">
      <input type="checkbox" checked={recording} onChange={event => change(event.target.checked)} data-signal-record />
      <span>{t("signalRecord")}</span>
    </label> : <p className="small muted">{t("signalAppOnly")}</p>}
    {log.error === "permission" && <Notice warn>{t("signalPermission")}</Notice>}
    <p className="small" role="status" data-signal-count={log.count}>{t("signalCount", { count: log.count })}</p>
    {summary?.operator && <p className="small muted">{t("signalOperator", { operator: summary.operator })}</p>}
    {measured && <p data-signal-observed>{t("signalObserved", { covered: summary.covered, silent: summary.noSignal })}
      {summary.lastSeenAt && <> {t("signalLast", { time: formatTripTime(atUtcPlus5(summary.lastSeenAt)) })}</>}</p>}
    <p className="small muted">{t("signalLimits")}</p>
    {log.count > 0 && <div className="action-row">
      {measured && <button type="button" className="secondary" onClick={openMap}>{t("openMap")}</button>}
      <button type="button" className="secondary" onClick={() => { if (window.confirm(t("signalDeleteConfirm"))) log.clear(); }}>
        <Icon icon={Trash2} />{t("signalDelete")}
      </button>
    </div>}
  </section>;
}
