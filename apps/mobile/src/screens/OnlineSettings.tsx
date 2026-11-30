import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Trash2 } from "lucide-react";
import type { Translate } from "../i18n/index.ts";
import { maskKey, ONLINE_MODELS, validKey } from "../domain/online.ts";
import type { KeyStorePort } from "../domain/online.ts";
import type { AppSettings } from "../domain/settings.ts";
import { Field, Icon, Notice, SectionTitle, SelectField } from "../ui.tsx";

export function OnlineSettings({ t, settings, change, keys }: {
  t: Translate; settings: AppSettings; change: (next: Partial<AppSettings>) => void; keys: KeyStorePort;
}) {
  /** Only the mask is kept on screen; the key itself is read when a request is sent. */
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<"invalid" | "store" | null>(null);

  useEffect(() => {
    let active = true;
    void keys.read().then(value => { if (active) setSaved(value ? maskKey(value) : null); }, () => {});
    return () => { active = false; };
  }, [keys]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = draft.trim();
    if (!validKey(value)) return setError("invalid");
    try {
      await keys.save(value);
      setSaved(maskKey(value));
      setDraft("");
      setError(null);
    } catch {
      setError("store");
    }
  }

  return <section className="card" data-online-settings>
    <SectionTitle>{t("onlineTitle")}</SectionTitle>
    <label className="check-field">
      <input type="checkbox" checked={settings.onlineAnswers} data-online-switch
        onChange={event => change({ onlineAnswers: event.target.checked })} />
      <span>{t("onlineSwitch")}</span>
    </label>
    <p className="small muted">{t("onlineWhatIsSent")}</p>
    {settings.onlineAnswers && <>
      <SelectField label={t("onlineModel")} value={settings.onlineModel}
        onChange={event => change({ onlineModel: event.target.value })}>
        {ONLINE_MODELS.map(model => <option key={model} value={model}>{model}</option>)}
      </SelectField>
      {saved ? <div className="stack">
        <p data-online-key-saved>{t("onlineKeySaved", { key: saved })}</p>
        <button type="button" className="secondary wide" onClick={() => void keys.remove().then(() => setSaved(null), () => setError("store"))}>
          <Icon icon={Trash2} />{t("onlineKeyDelete")}
        </button>
      </div> : <form onSubmit={save} className="stack">
        <Field label={t("onlineKey")} type="password" value={draft} autoComplete="off" autoCapitalize="off"
          autoCorrect="off" spellCheck={false} onChange={event => { setDraft(event.target.value); setError(null); }} />
        <button type="submit" className="secondary wide" disabled={!draft.trim()}>{t("onlineKeySave")}</button>
        <p className="small muted">{t("onlineKeyNeeded")}</p>
      </form>}
      {error && <Notice error>{t(error === "invalid" ? "onlineKeyInvalid" : "onlineKeyStoreFailed")}</Notice>}
      <p className="small muted">{t(keys.protected ? "onlineKeyKeystore" : "onlineKeyWeb")}</p>
    </>}
  </section>;
}
