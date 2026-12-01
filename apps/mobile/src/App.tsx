import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlarmClock, ArrowLeft, CarFront, MapIcon, MessageCircle, Route, Settings as SettingsIcon } from "lucide-react";
import { translate } from "./i18n/index.ts";
import { createCheckIn } from "./bridge.ts";
import { MAX_PLAN_EDGES, simulatorOrigin } from "./domain/psp-provider.ts";
import type { PlaceChoice } from "./domain/places.ts";
import { createVehicleSession } from "./domain/vehicle-session.ts";
import { emptyProfile } from "./domain/vehicle-profile.ts";
import { initialCheckIn } from "./domain/check-in.ts";
import type { CheckInState } from "./domain/check-in.ts";
import { buildTrip, defaultsOf, newPlan, planFromInput } from "./domain/plan.ts";
import type { Endpoint, Plan } from "./domain/plan.ts";
import { loadPlanDefaults, loadSettings, savePlanDefaults, saveSettings } from "./domain/settings.ts";
import type { AppSettings } from "./domain/settings.ts";
import { asNumber, asRecord } from "./domain/trip.ts";
import type { Assessment, TripInput } from "./domain/trip.ts";
import type { MobileServices, RegionInfo } from "./services.ts";
import { AppMark, Icon, Segmented } from "./ui.tsx";
import { OfflineChat } from "./screens/OfflineChat.tsx";
import { initialContext } from "./domain/assistant.ts";
import { watchKeyboard } from "./keyboard.ts";
import { applyTheme } from "./theme.ts";
import type { Language } from "./i18n/index.ts";
import { Assistant } from "./screens/Assistant.tsx";
import { Developer } from "./screens/Developer.tsx";
import { MapScreen } from "./screens/MapScreen.tsx";
import { endpointName, PlanScreen } from "./screens/Plan.tsx";
import { RiskScreen } from "./screens/Risk.tsx";
import { Settings } from "./screens/Settings.tsx";
import { Sos } from "./screens/Sos.tsx";
import { TripScreen } from "./screens/Trip.tsx";
import { weatherSourceText } from "./screens/WeatherCard.tsx";
import { appliesAutomatically, effectiveWeather, suggestionId, weatherKeys, withDayWeather } from "./domain/weather.ts";
import { useTripWeather } from "./useTripWeather.ts";
import { useSignalLog } from "./useSignalLog.ts";
import { SignalCard } from "./screens/SignalCard.tsx";
import { Vehicle } from "./screens/Vehicle.tsx";

const tabs = [
  { page: "plan", label: "tabPlan", icon: Route },
  { page: "map", label: "tabMap", icon: MapIcon },
  { page: "trip", label: "tabTrip", icon: AlarmClock },
  { page: "assistant", label: "tabAssistant", icon: MessageCircle },
  { page: "vehicle", label: "tabVehicle", icon: CarFront },
] as const;
const pageNames = ["plan", "risk", "map", "trip", "sos", "assistant", "chat", "vehicle", "settings", "developer"] as const;
type Page = (typeof pageNames)[number];
const tabOf: Record<Page, Page> = {
  plan: "plan", risk: "plan", map: "map", trip: "trip", sos: "trip", assistant: "assistant", chat: "assistant",
  vehicle: "vehicle", settings: "settings", developer: "settings",
};
/** Pages opened from inside a tab; their header shows a back arrow to this parent. */
const parentOf: Partial<Record<Page, Page>> = { risk: "plan", sos: "trip", settings: "plan", developer: "settings" };

function pageFromHash(hash: string): Page {
  const name = hash.replace(/^#\/?/, "").split("/")[0] ?? "";
  return (pageNames as readonly string[]).includes(name) ? name as Page : "plan";
}

export type RegionState = { phase: "loading" } | { phase: "ready"; info: RegionInfo } | { phase: "failed"; message: string };
export type GpsState = { phase: "idle" | "locating" | "denied" | "unavailable" } | { phase: "far"; km: number | null };

export function App({ services }: { services: MobileServices }) {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const language = settings.language;
  const t = translate(language);
  const [page, setPage] = useState<Page>(() => pageFromHash(window.location.hash));
  const [visited, setVisited] = useState<ReadonlySet<Page>>(() => new Set([pageFromHash(window.location.hash)]));
  const [region, setRegion] = useState<RegionState>({ phase: "loading" });
  const [places, setPlaces] = useState<PlaceChoice[]>([]);
  const [plan, setPlan] = useState<Plan>(() => newPlan(loadPlanDefaults(), Date.now()));
  const [imported, setImported] = useState<TripInput | null>(null);
  const [result, setResult] = useState<Assessment | null>(null);
  const [assessedPlan, setAssessedPlan] = useState<string | null>(null);
  const [comparison, setComparison] = useState<Assessment | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [gps, setGps] = useState<GpsState>({ phase: "idle" });
  const [tracking, setTracking] = useState<CheckInState>(initialCheckIn);
  const vehicleSession = useMemo(() => createVehicleSession(), []);
  const [vehicle, setVehicle] = useState(() => vehicleSession.frame());
  const [vehicleProfile, setVehicleProfile] = useState(emptyProfile);
  const autoLocated = useRef(false);

  // The route without weather drives the forecast lookup; the forecast then completes the trip record.
  const route = useMemo(() => !imported && region.phase === "ready" ? buildTrip(plan) : null, [imported, region.phase, plan]);
  const weather = useTripWeather(services, route);
  const [acceptedWeather, setAcceptedWeather] = useState<string | null>(null);
  const weatherAccepted = weather.result !== null && acceptedWeather === suggestionId(weather.routeKey, weather.result);
  const effective = useMemo(() => effectiveWeather(
    { temperature: plan.temperature, gust: plan.gust, rain: plan.rain }, weather.result, weatherAccepted),
  [plan.temperature, plan.gust, plan.rain, weather.result, weatherAccepted]);
  const filled = useMemo<Plan>(() => ({ ...plan, ...effective.values }), [plan, effective]);
  const input = useMemo(() => {
    if (imported) return imported;
    const trip = buildTrip(filled);
    // A trip of several days gets each day's own forecast for the fields the traveller left empty.
    const applied = weather.result !== null && (appliesAutomatically(weather.result) || weatherAccepted);
    return trip && withDayWeather(trip, weather.result, effective.origins, applied);
  }, [imported, filled, weather.result, effective.origins, weatherAccepted]);
  const signalRefused = useCallback(() => setSettings(previous => ({ ...previous, recordSignal: false })), []);
  const signal = useSignalLog(services, settings.recordSignal,
    region.phase === "ready" ? region.info.fingerprint : null, signalRefused);
  const observedKey = signal.summary?.key ?? "";
  const planKey = `${JSON.stringify(input)}|${observedKey}`;
  const stale = result !== null && assessedPlan !== planKey;
  const origin = simulatorOrigin(settings.pspServer);
  const checkIn = useMemo(() => services.checkIn
    ?? (origin && !(settings.developer && settings.inAppSimulator) ? createCheckIn(origin, services.agentRuntime) : undefined),
  [services, origin, settings.developer, settings.inAppSimulator]);
  const simulator = !checkIn && settings.developer && settings.inAppSimulator;
  const tripRangeKm = asNumber(asRecord(input?.vehicle)?.full_range_km) ?? null;
  const labels = imported ? { from: "", to: "" }
    : { from: endpointName(t, plan.from, places), to: endpointName(t, plan.to, places) };
  const weatherNote = weatherKeys.every(key => effective.origins[key] === "manual") ? t("weatherOriginManual")
    : weatherKeys.some(key => ["forecast", "stale", "climatology"].includes(effective.origins[key]))
      ? weatherSourceText(t, weather) : null;
  // The offline chat's cited part is the app's own assistant, with the planned trip as its context.
  const chatTrip = useRef(input);
  chatTrip.current = input;
  const regionReady = region.phase === "ready";
  const trusted = useMemo(() => regionReady ? async (question: string, lang: Language) => {
    const trip = chatTrip.current ?? { trip_id: "", days: [] };
    const answer = await services.ask({ qid: "chat", lang, question, context: initialContext(trip) }, trip);
    return { text: answer.text, citations: answer.citations.map(citation => citation.uri), abstained: answer.abstained };
  } : undefined, [services, regionReady]);
  const planEdges = result?.segments.flatMap(segment => segment.edgeIds).slice(0, MAX_PLAN_EDGES);

  const changeSettings = useCallback((next: Partial<AppSettings>) => setSettings(previous => ({ ...previous, ...next })), []);
  useEffect(() => {
    saveSettings(settings);
    document.documentElement.lang = settings.language;
    applyTheme(settings.theme);
  }, [settings]);
  useEffect(() => watchKeyboard(), []);
  useEffect(() => savePlanDefaults(defaultsOf(plan)), [plan]);

  // The regional road graph loads in the engine worker right away; the UI stays usable meanwhile.
  const loadRegion = useCallback(async (load: () => Promise<RegionInfo>) => {
    setRegion({ phase: "loading" });
    try {
      const info = await load();
      setRegion({ phase: "ready", info });
    } catch (error) {
      setRegion({ phase: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  }, []);
  useEffect(() => { void loadRegion(() => services.loadRegion()); }, [services, loadRegion]);
  useEffect(() => {
    if (region.phase !== "ready") return;
    let active = true;
    void services.places(language).then(list => { if (active) setPlaces(list); }).catch(() => {});
    return () => { active = false; };
  }, [services, region, language]);

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setGps({ phase: "unavailable" });
      return;
    }
    setGps({ phase: "locating" });
    navigator.geolocation.getCurrentPosition(async position => {
      const at: [number, number] = [position.coords.longitude, position.coords.latitude];
      const snapped = await services.nearest(at).catch(() => null);
      if (!snapped) {
        setGps({ phase: "far", km: null });
        return;
      }
      setGps({ phase: "idle" });
      const from: Endpoint = {
        kind: "gps", node: snapped.node, km: snapped.km, at,
        accuracyM: Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null, atMs: position.timestamp,
      };
      setImported(null);
      setPlan(previous => ({ ...previous, from }));
    }, error => setGps({ phase: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable" }),
    { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 });
  }, [services]);
  // Start from the current position by default, once the road data is there.
  useEffect(() => {
    if (region.phase === "ready" && !autoLocated.current && !plan.from) {
      autoLocated.current = true;
      locate();
    }
  }, [region, plan.from, locate]);

  useEffect(() => vehicleSession.subscribe(setVehicle), [vehicleSession]);
  // The adapter is released as soon as the vehicle screen is left (packages/vehicle/README.md).
  useEffect(() => {
    if (page !== "vehicle") void vehicleSession.disconnect();
  }, [page, vehicleSession]);

  // The server's zone arrives as edge intervals; it is drawn once per version with the phone's graph.
  const drawnZone = useRef<{ generatedAt: string; zone: CheckInState["zone"] } | null>(null);
  const updateTracking = useCallback((next: CheckInState) => {
    const server = next.serverZone;
    if (server) {
      if (drawnZone.current?.generatedAt === server.generatedAt) {
        setTracking({ ...next, zone: drawnZone.current.zone });
        return;
      }
      void services.zoneLines(server.intervals).then(({ ranked }) => {
        const zone = ranked.length ? { ranked, lines: ranked.map(item => item.line), computedAt: server.generatedAt } : undefined;
        drawnZone.current = { generatedAt: server.generatedAt, zone };
        setTracking({ ...next, zone });
      }, () => setTracking(next));
      return;
    }
    // Only the developer simulator synthesises search evidence; a server reports its own.
    if (simulator && next.phase === "alert" && !next.point && next.alertAt && input) {
      void services.demoSearch(input, next.alertAt).then(evidence => setTracking(evidence ? { ...next, ...evidence } : next),
        () => setTracking(next));
      return;
    }
    setTracking(next);
  }, [simulator, services, input]);

  useEffect(() => {
    const onHash = () => {
      const next = pageFromHash(window.location.hash);
      setPage(next);
      setVisited(previous => previous.has(next) ? previous : new Set([...previous, next]));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const open = useCallback((next: Page) => { window.location.hash = `/${next}`; }, []);

  const changePlan = useCallback((next: Plan) => {
    setImported(null);
    setPlan(next);
  }, []);

  async function run(next: TripInput, routeId: string | null, baseline?: Assessment, routeSearch?: boolean) {
    setBusy(true);
    setFailure(null);
    try {
      const assessment = await services.assess(next, routeId, routeSearch === undefined ? undefined : { routeSearch });
      setResult(assessment);
      setAssessedPlan(`${JSON.stringify(next)}|${observedKey}`);
      setComparison(previous => baseline ? previous ?? baseline : null);
      return true;
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function assessPlan() {
    if (!input) return;
    if (await run(input, null)) open("risk");
  }

  async function applyWhatIf(candidate: { input: TripInput; routeId: string | null }) {
    if (!result) return;
    if (imported) setImported(candidate.input);
    else {
      // A what-if never changes the weather: forecast values must not turn into hand-entered ones.
      setPlan(previous => ({
        ...planFromInput(candidate.input, previous),
        temperature: previous.temperature, gust: previous.gust, rain: previous.rain,
      }));
    }
    await run(candidate.input, candidate.routeId, result);
  }

  function importTrip(trip: TripInput) {
    setImported(trip);
    setPlan(previous => planFromInput(trip, previous));
    setResult(null);
    setComparison(null);
  }

  // Screens stay mounted after the first visit so that chat history, drafts and the in-memory
  // simulator PIN hash survive navigation.
  const keep = (name: Page, content: ReactNode) => visited.has(name)
    ? <div hidden={page !== name} data-page={name}>{content}</div> : null;
  const currentTab = tabOf[page];
  // Tab pages are titled with their tab label, so the header and the tab bar always agree.
  const titleKey = ({
    plan: "tabPlan", risk: "riskTitle", map: "tabMap", trip: "tabTrip", sos: "sos", assistant: "tabAssistant", chat: "tabAssistant",
    vehicle: "tabVehicle", settings: "settingsTitle", developer: "developerTitle",
  } as const)[page];
  const parent = parentOf[page];
  const back = () => {
    if (window.history.length > 1) window.history.back();
    else if (parent) open(parent);
  };

  return <div className="app">
    <a className="skip-link" href="#content" onClick={event => {
      event.preventDefault();
      document.getElementById("content")?.focus();
    }}>{t("skip")}</a>
    <header className={`topbar${parent ? " has-back" : ""}`}>
      {parent && <button type="button" className="icon-button topbar-back" onClick={back} aria-label={t("back")}>
        <Icon icon={ArrowLeft} />
      </button>}
      <div className="topbar-title">
        {!parent && <AppMark variant="glyph" size={28} />}
        <h1>{t(titleKey)}</h1>
      </div>
      {region.phase === "loading" && <span className="status-chip" role="status">{t("regionLoadingShort")}</span>}
      {page !== "sos" && <button type="button" className="sos-pill" onClick={() => open("sos")} aria-label={t("sosOpen")}>SOS</button>}
      {currentTab !== "settings" && <button type="button" className="icon-button" onClick={() => open("settings")}
        aria-label={t("settingsTitle")}><Icon icon={SettingsIcon} /></button>}
    </header>
    <main id="content" tabIndex={-1} className={page === "map" ? "full-bleed" : ""}>
      {keep("plan", <PlanScreen t={t} language={language} plan={plan} changePlan={changePlan} places={places}
        region={region} gps={gps} locate={locate} imported={imported !== null} busy={busy} failure={failure}
        weather={{
          weather, effective, accepted: weatherAccepted,
          accept: () => weather.result && setAcceptedWeather(suggestionId(weather.routeKey, weather.result)),
          edit: (key, value) => changePlan({ ...plan, [key]: value }),
          reset: () => changePlan(weatherKeys.reduce((next, key) => ({ ...next, [key]: "" }), plan)),
        }}
        result={stale ? null : result} assess={() => void assessPlan()} openRisk={() => open("risk")}
        vehicle={vehicle} vehicleProfile={vehicleProfile} tripRangeKm={tripRangeKm} openVehicle={() => open("vehicle")} />)}
      {keep("risk", <RiskScreen t={t} language={language} result={result} input={input} stale={stale} places={places}
        kbPlaces={services.kbPlaces()} comparison={comparison} busy={busy} clearComparison={() => setComparison(null)}
        apply={candidate => void applyWhatIf(candidate)}
        searchRoutes={() => { if (input && result) void run(input, result.routeId, comparison ?? undefined, true); }}
        openMap={() => open("map")} openTrip={() => open("trip")} editPlan={() => open("plan")} developer={settings.developer}
        labels={labels}
        weatherNote={imported ? null : weatherNote}
        observedNote={observedKey && signal.summary ? t("signalApplied", {
          covered: signal.summary.covered, silent: signal.summary.noSignal }) : null} />)}
      {page === "map" && <MapScreen t={t} language={language} result={stale ? null : result} tracking={tracking}
        simulator={simulator} kbPlaces={services.kbPlaces()} places={places} labels={labels}
        observed={signal.summary?.features ?? null} />}
      {keep("trip", <TripScreen t={t} trip={input} result={stale ? null : result} state={tracking} update={updateTracking}
        provider={checkIn} simulator={simulator} serverSet={Boolean(origin)}
        routeEdgeIds={planEdges} syntheticRoute={!(result?.region === "bundled" && planEdges?.length)}
        agentRuntime={settings.developer ? services.agentRuntime : undefined}
        openSettings={() => open("settings")} openSos={() => open("sos")} openPlan={() => open("plan")}
        extra={<SignalCard t={t} log={signal} recording={settings.recordSignal}
          change={recordSignal => changeSettings({ recordSignal })} openMap={() => open("map")} />} />)}
      {keep("sos", <Sos t={t} trip={input} places={places} services={services} />)}
      {tabOf[page] === "assistant" && <div className="assistant-modes">
        <Segmented label={t("assistantTitle")} value={page === "chat" ? "chat" : "assistant"}
          options={[{ value: "assistant", label: t("assistantModeCited") }, { value: "chat", label: t("assistantModeChat") }]}
          onChange={next => open(next)} />
      </div>}
      {keep("chat", <OfflineChat language={language} places={services.kbPlaces} trusted={trusted} />)}
      {keep("assistant", <Assistant key={region.phase === "ready" ? region.info.fingerprint : "loading"} t={t}
        trip={input} services={services} ready={region.phase === "ready"} />)}
      {keep("vehicle", <Vehicle t={t} services={services} session={vehicleSession} frame={vehicle}
        profile={vehicleProfile} changeProfile={setVehicleProfile} tripRangeKm={tripRangeKm}
        nextFuelKm={result?.nextFuelKm ?? null} active={page === "vehicle"} developer={settings.developer} />)}
      {keep("settings", <Settings t={t} settings={settings} change={changeSettings} services={services} region={region}
        openDeveloper={() => open("developer")} />)}
      {settings.developer && keep("developer", <Developer t={t} services={services} settings={settings} change={changeSettings}
        result={result} input={input} importTrip={importTrip}
        loadGraph={source => loadRegion(() => services.loadRoadGraph(source))}
        reloadRegion={() => loadRegion(() => services.loadRegion())} />)}
    </main>
    <nav className="tabbar" aria-label={t("navigation")}>
      {tabs.map(tab => <button type="button" key={tab.page} aria-current={currentTab === tab.page ? "page" : undefined}
        onClick={() => open(tab.page)}>
        <span className="tab-icon"><Icon icon={tab.icon} /></span>
        <span>{t(tab.label)}</span>
      </button>)}
    </nav>
  </div>;
}
