import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { createMobileServices } from "./services.ts";
import { startAgentFallback } from "./bridge.ts";
import { loadSettings } from "./domain/settings.ts";
import { applyTheme } from "./theme.ts";
// Golos Text (OFL): a wayfinding face with full Kazakh Cyrillic, bundled so it works offline.
import "@fontsource-variable/golos-text/wght.css";
import "./styles.css";

startAgentFallback();
// Before the first paint, so no frame is drawn in the other theme.
applyTheme(loadSettings().theme);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App services={createMobileServices()} />
  </StrictMode>,
);
