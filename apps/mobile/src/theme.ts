// Applies the chosen theme to the page and to the Android activity.
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { Theme } from "./domain/settings.ts";

interface AppearancePort {
  setNightMode(options: { mode: "system" | "light" | "dark" }): Promise<void>;
}

const appearance = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("Appearance")
  ? registerPlugin<AppearancePort>("Appearance") : null;

/** "sun" is a light theme: black ink on white. */
export const nightMode = (theme: Theme) => theme === "system" ? "system" : theme === "dark" ? "dark" : "light";

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  const next = theme === "system" ? null : theme;
  if (root.getAttribute("data-theme") !== next) {
    // Colours that animate while every token changes at once can keep the old theme's value on
    // Android WebView (white label or dark field left on a light page), so they switch instantly.
    root.setAttribute("data-theme-switching", "");
    if (next === null) root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", next);
    requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute("data-theme-switching")));
  }
  // The native date and time pickers, select lists and dialogs follow the activity, not the CSS.
  void appearance?.setNightMode({ mode: nightMode(theme) }).catch(() => {});
}
