import { useState } from "react";
import type { TextKey, Translate } from "../i18n/index.ts";
import type { AiReport, AiSettings, AiState, NativeAi } from "../domain/native-ai.ts";
import type { AskKbPlace } from "@remiel/ai";

const states: Record<AiState["state"], TextKey> = { off: "aiOff", ready: "aiReady", unavailable: "aiUnavailable" };

/** APK only. Both models are optional and off by default. */
export function AiPanel({ t, ai, places }: { t: Translate; ai: NativeAi; places: () => readonly AskKbPlace[] }) {
  const [settings, setSettings] = useState<AiSettings>(() => ai.settings());
  const [report, setReport] = useState<AiReport | null>(null);
  const [busy, setBusy] = useState(false);

  function change(next: AiSettings) {
    setSettings(next);
    setReport(null);
    void ai.save(next);
  }

  async function check() {
    setBusy(true);
    try {
      setReport(await ai.check(places()));
    } finally {
      setBusy(false);
    }
  }

  const line = (label: TextKey, value: AiState) => <p className="muted" data-ai={value.state}>
    {t(label)}: {t(states[value.state])}{value.detail && <> <code>{value.detail}</code></>}
  </p>;

  return <details className="form-details">
    <summary>{t("aiTitle")}</summary>
    <p className="muted">{t("aiNote")}</p>
    <label className="check-field">
      <input type="checkbox" checked={settings.dense} disabled={busy}
        onChange={event => change({ ...settings, dense: event.target.checked })} />
      <span>{t("aiDense")}</span>
    </label>
    <label className="check-field">
      <input type="checkbox" checked={settings.llm} disabled={busy}
        onChange={event => change({ ...settings, llm: event.target.checked })} />
      <span>{t("aiLlm")}</span>
    </label>
    <button type="button" className="secondary wide" disabled={busy || (!settings.dense && !settings.llm)}
      onClick={() => void check()}>{t(busy ? "asking" : "aiCheck")}</button>
    {report && <div aria-live="polite">{line("aiDense", report.dense)}{line("aiLlm", report.llm)}</div>}
  </details>;
}
