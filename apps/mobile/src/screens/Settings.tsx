import { useRef, useState } from "react";
import { Code2 } from "lucide-react";
import { languages } from "../i18n/index.ts";
import type { Language, TextKey, Translate } from "../i18n/index.ts";
import { simulatorTransport } from "../bridge.ts";
import { simulatorOrigin } from "../domain/psp-provider.ts";
import type { AppSettings, Theme } from "../domain/settings.ts";
import type { MobileServices } from "../services.ts";
import type { RegionState } from "../App.tsx";
import { AppMark, Field, Icon, Notice, Segmented, SectionTitle } from "../ui.tsx";
import { AiPanel } from "./AiPanel.tsx";
import { OnlineSettings } from "./OnlineSettings.tsx";
import { onlineAvailable } from "../domain/online.ts";

const themes: { value: Theme; label: TextKey }[] = [
  { value: "system", label: "themeSystem" }, { value: "light", label: "themeLight" },
  { value: "dark", label: "themeDark" }, { value: "sun", label: "themeSun" },
];
const APP_VERSION = "0.1.0";

export function Settings({ t, settings, change, services, region, openDeveloper }: {
  t: Translate; settings: AppSettings; change: (next: Partial<AppSettings>) => void; services: MobileServices;
  region: RegionState; openDeveloper: () => void;
}) {
  const [health, setHealth] = useState<"idle" | "checking" | "ok" | "failed">("idle");
  const [healthDetail, setHealthDetail] = useState("");
  const taps = useRef(0);
  const origin = simulatorOrigin(settings.pspServer);

  async function check() {
    if (!origin) return;
    setHealth("checking");
    setHealthDetail("");
    try {
      const response = await simulatorTransport({ method: "GET", url: `${origin}/health`, headers: { accept: "application/json" } });
      const ok = response.status === 200 && (response.body as { ok?: unknown } | null)?.ok === true;
      setHealth(ok ? "ok" : "failed");
      if (!ok) setHealthDetail(`HTTP ${response.status}`);
    } catch (error) {
      setHealth("failed");
      setHealthDetail(error instanceof Error ? error.message : String(error));
    }
  }

  function tapVersion() {
    taps.current += 1;
    if (taps.current >= 7 && !settings.developer) {
      change({ developer: true });
      taps.current = 0;
    }
  }

  return <div className="stack-lg">
    <section>
      <SectionTitle>{t("language")}</SectionTitle>
      <Segmented label={t("language")} value={settings.language}
        options={(Object.entries(languages) as [Language, string][]).map(([value, label]) => ({ value, label }))}
        onChange={language => change({ language })} />
      <p className="muted">{t("translationNote")}</p>
    </section>

    <section>
      <SectionTitle>{t("theme")}</SectionTitle>
      <Segmented label={t("theme")} value={settings.theme} options={themes.map(entry => ({ value: entry.value, label: t(entry.label) }))}
        onChange={theme => change({ theme })} />
      <p className="muted">{t("themeSunHint")}</p>
    </section>

    <section className="card">
      <SectionTitle>{t("pspServerTitle")}</SectionTitle>
      <p className="muted">{t("pspServerIntro")}</p>
      <Field label={t("simulatorAddressLabel")} hint={t("simulatorAddressHint")} inputMode="url" autoCapitalize="off" autoCorrect="off"
        placeholder="http://192.168.0.10:8787" value={settings.pspServer} onChange={event => { setHealth("idle"); change({ pspServer: event.target.value }); }} />
      {settings.pspServer.trim() && !origin && <Notice warn>{t("pspServerInvalid")}</Notice>}
      <button type="button" className="secondary wide" disabled={!origin || health === "checking"} onClick={() => void check()} data-health-check>
        {t(health === "checking" ? "pspChecking" : "pspCheck")}
      </button>
      {health === "ok" && <Notice>{t("pspHealthOk")}</Notice>}
      {health === "failed" && <Notice error>{t("pspHealthFailed")} {healthDetail && <code>{healthDetail}</code>}</Notice>}
    </section>

    <section className="card">
      <SectionTitle>{t("offlineData")}</SectionTitle>
      {region.phase === "ready" ? <p data-region={region.info.kind}>{t(region.info.kind === "bundled" ? "regionBundled" : "regionImported",
        { nodes: region.info.nodes, edges: region.info.edges, date: region.info.dataDate ?? t("dateNotStated") })}</p>
        : region.phase === "loading" ? <p className="muted">{t("regionLoading")}</p>
          : <Notice error>{t("regionFailed")} <code>{region.message}</code></Notice>}
      <p className="muted">{t("kbCount", { count: services.kbPlaces().length })}</p>
    </section>

    {onlineAvailable && <OnlineSettings t={t} settings={settings} change={change} keys={services.onlineKeys} />}

    {services.ai && <section className="card">
      <SectionTitle>{t("aiTitle")}</SectionTitle>
      <AiPanel t={t} ai={services.ai} places={() => services.kbPlaces()} />
    </section>}

    <section className="card">
      <SectionTitle>{t("about")}</SectionTitle>
      <button type="button" className="settings-row" onClick={tapVersion} data-version>
        <span className="item-icon"><AppMark size={32} /></span>
        <span><strong>Remiel {APP_VERSION}</strong><small>{t("aboutDetail")}</small></span>
        <span />
      </button>
      <p className="small muted">{t("licences")}</p>
      {settings.developer && <button type="button" className="settings-row" onClick={openDeveloper} data-developer>
        <span className="item-icon"><Icon icon={Code2} /></span>
        <span><strong>{t("developerTitle")}</strong><small>{t("developerDetail")}</small></span>
        <span className="dev-badge">DEV</span>
      </button>}
    </section>
  </div>;
}
