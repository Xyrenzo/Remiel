// App settings kept on the device (localStorage). Every read tolerates missing or blocked storage.
import { isLanguage } from "../i18n/index.ts";
import type { Language } from "../i18n/index.ts";

export type Theme = "system" | "light" | "dark" | "sun";

export interface AppSettings {
  language: Language;
  theme: Theme;
  /** Address of the PSP check-in server (the traveller's laptop or own server). Empty = not set up. */
  pspServer: string;
  /** Hidden developer section: simulators, replays, file imports, raw records. */
  developer: boolean;
  /** Developer only: run check-in against the in-app simulator instead of a server. */
  inAppSimulator: boolean;
  /** Record the phone's signal with GPS (kept on the device) to mark measured coverage. */
  recordSignal: boolean;
  /** Rephrase assistant answers online with the traveller's own key. Off by default. */
  onlineAnswers: boolean;
  onlineModel: string;
}

const keys = {
  language: "remiel.language", theme: "remiel.theme", pspServer: "remiel.psp.address",
  developer: "remiel.developer", inAppSimulator: "remiel.dev.inAppSimulator",
  recordSignal: "remiel.coverage.record",
  onlineAnswers: "remiel.online.answers", onlineModel: "remiel.online.model",
} as const;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept for this launch only.
  }
}

function deviceLanguage(): Language {
  const device = typeof navigator === "undefined" ? "" : navigator.language.slice(0, 2);
  return isLanguage(device) ? device : "ru";
}

export function loadSettings(): AppSettings {
  const language = read(keys.language);
  const theme = read(keys.theme);
  return {
    language: isLanguage(language) ? language : deviceLanguage(),
    theme: theme === "light" || theme === "dark" || theme === "sun" ? theme : "system",
    pspServer: read(keys.pspServer) ?? "",
    developer: read(keys.developer) === "1",
    inAppSimulator: read(keys.inAppSimulator) === "1",
    recordSignal: read(keys.recordSignal) === "1",
    onlineAnswers: read(keys.onlineAnswers) === "1",
    onlineModel: read(keys.onlineModel) === "claude-sonnet-5-5" ? "claude-sonnet-5-5" : "claude-haiku-5-5",
  };
}

export function saveSettings(settings: AppSettings) {
  write(keys.language, settings.language);
  write(keys.theme, settings.theme);
  write(keys.pspServer, settings.pspServer);
  write(keys.developer, settings.developer ? "1" : "0");
  write(keys.inAppSimulator, settings.inAppSimulator ? "1" : "0");
  write(keys.recordSignal, settings.recordSignal ? "1" : "0");
  write(keys.onlineAnswers, settings.onlineAnswers ? "1" : "0");
  write(keys.onlineModel, settings.onlineModel);
}

/** Last trip parameters the traveller entered (vehicle, party, water), reused for the next plan. */
export interface PlanDefaults {
  drive: string;
  fullRange: string;
  fuelPercent: string;
  vehicles: string;
  people: string;
  water: string;
}

const planKey = "remiel.plan.defaults";
export const emptyPlanDefaults: PlanDefaults = { drive: "", fullRange: "", fuelPercent: "100", vehicles: "1", people: "1", water: "" };

export function loadPlanDefaults(): PlanDefaults {
  try {
    const value = JSON.parse(read(planKey) ?? "null") as Partial<PlanDefaults> | null;
    if (!value || typeof value !== "object") return { ...emptyPlanDefaults };
    const pick = (key: keyof PlanDefaults) => typeof value[key] === "string" ? value[key] : emptyPlanDefaults[key];
    return {
      drive: pick("drive"), fullRange: pick("fullRange"), fuelPercent: pick("fuelPercent"),
      vehicles: pick("vehicles"), people: pick("people"), water: pick("water"),
    };
  } catch {
    return { ...emptyPlanDefaults };
  }
}

export function savePlanDefaults(defaults: PlanDefaults) {
  write(planKey, JSON.stringify(defaults));
}
