import { RefreshCw, RotateCcw } from "lucide-react";
import { OPEN_METEO_ATTRIBUTION } from "@remiel/weather";
import type { TextKey, Translate } from "../i18n/index.ts";
import { appliesAutomatically, suggestedValues, weatherKeys } from "../domain/weather.ts";
import type { effectiveWeather, FieldOrigin, WeatherKey } from "../domain/weather.ts";
import type { TripWeather } from "../useTripWeather.ts";
import { Icon, Notice, SectionTitle, Stepper } from "../ui.tsx";

const originLabels: Record<FieldOrigin, TextKey> = {
  manual: "weatherOriginManual", forecast: "weatherOriginForecast", stale: "weatherOriginStale",
  climatology: "weatherOriginClimatology", none: "weatherOriginNone",
};
const fieldLabels: Record<WeatherKey, TextKey> = { temperature: "temperature", gust: "gust", rain: "rain" };

export function ageText(t: Translate, ageMs: number | null): string {
  if (ageMs === null) return t("weatherAgeUnknown");
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return t("weatherAgeNow");
  if (minutes < 60) return t("weatherAgeMinutes", { value: minutes });
  if (minutes < 48 * 60) return t("weatherAgeHours", { value: Math.floor(minutes / 60) });
  return t("weatherAgeDays", { value: Math.floor(minutes / 1440) });
}

/** One line saying where the weather comes from and how old it is. */
export function weatherSourceText(t: Translate, weather: TripWeather): string {
  const result = weather.result;
  if (!result) return t(weather.loading ? "weatherLoading" : "weatherNeedsRoute");
  if (result.source === "unavailable") return t("weatherUnavailable");
  if (result.source === "climatology") {
    return t("weatherClimatology", {
      from: result.climatologyPeriod?.startYear ?? 1991, to: result.climatologyPeriod?.endYear ?? 2020,
    });
  }
  const age = ageText(t, result.cache?.ageMs ?? null);
  return t(result.cache?.stale ? "weatherStale" : "weatherForecast", { age });
}

export function WeatherCard({ t, weather, effective, accepted, accept, edit, reset, missing }: {
  t: Translate; weather: TripWeather; effective: ReturnType<typeof effectiveWeather>; accepted: boolean;
  accept: () => void; edit: (key: WeatherKey, value: string) => void; reset: () => void; missing: ReadonlySet<string>;
}) {
  const result = weather.result;
  const manual = weatherKeys.some(key => effective.origins[key] === "manual");
  const suggestion = result && result.source !== "unavailable" && !appliesAutomatically(result) && !accepted
    ? suggestedValues(result) : null;
  const minus = t("decrease");
  const plus = t("increase");

  return <section className="card" data-weather={result?.source ?? "none"}>
    <SectionTitle>{t("weatherRouteTitle")}</SectionTitle>
    <p role="status" data-weather-status>{weatherSourceText(t, weather)}</p>
    {weather.loading && result && <p className="small muted">{t("weatherLoading")}</p>}
    {weather.failed && <Notice warn>{t("weatherFailed")}</Notice>}
    {result?.warnings.includes("forecast_incomplete") && <Notice warn>{t("weatherIncomplete")}</Notice>}
    {suggestion && <div className="weather-suggestion">
      <p><strong>{t("weatherSuggestion", {
        temperature: suggestion.temperature || "—", gust: suggestion.gust || "—", rain: suggestion.rain || "—",
      })}</strong></p>
      <p className="small muted">{t(result?.source === "climatology" ? "weatherClimatologyNote" : "weatherStaleNote")}</p>
      <button type="button" className="secondary wide" onClick={accept} data-weather-accept>{t("weatherAccept")}</button>
    </div>}
    <div className="grid-2">
      {weatherKeys.map(key => <Stepper key={key} label={t(fieldLabels[key])} value={effective.values[key]}
        {...(key === "temperature" ? { min: -40, max: 55 } : {})} step={1} decrease={minus} increase={plus}
        onChange={value => edit(key, value)} missing={missing.has(key)}
        hint={effective.origins[key] === "manual" ? t(originLabels.manual) : undefined} />)}
    </div>
    <div className="action-row">
      {result && <button type="button" className="secondary" disabled={weather.loading} onClick={weather.refresh} data-weather-refresh>
        <Icon icon={RefreshCw} />{t("weatherRefresh")}
      </button>}
      {manual && <button type="button" className="secondary" onClick={reset} data-weather-reset>
        <Icon icon={RotateCcw} />{t("weatherReset")}
      </button>}
    </div>
    <p className="small muted">
      {result?.source === "climatology" ? t("weatherClimatologyCredit") : <>
        <a href={OPEN_METEO_ATTRIBUTION.url} target="_blank" rel="noreferrer">{OPEN_METEO_ATTRIBUTION.label}</a>
        {" · "}<a href={OPEN_METEO_ATTRIBUTION.licenseUrl} target="_blank" rel="noreferrer">CC BY 4.0</a>
        {" · "}{t("weatherCredit")}
      </>}
    </p>
    <p className="small muted">{t("weatherPrivacy")}</p>
  </section>;
}
