import { lazy, Suspense, useMemo, useRef, useState } from "react";
import type { AskKbPlace } from "@remiel/ai";
import { FolderOpen, Layers, LocateFixed, Maximize, Navigation, Route as RouteIcon, X } from "lucide-react";
import type { Language, TextKey, Translate } from "../i18n/index.ts";
import type { CheckInState } from "../domain/check-in.ts";
import { mapOverlays, OBSERVED_COLORS, overlayColors } from "../domain/map.ts";
import type { ObservedSummary } from "../domain/observed.ts";
import { poiStyles } from "../domain/poi.ts";
import type { PoiCategory } from "../domain/poi.ts";
import type { PlaceChoice } from "../domain/places.ts";
import { formatTripTime, levelLabels, readNodes } from "../domain/trip.ts";
import type { Assessment } from "../domain/trip.ts";
import { Icon, PoiBadge, Sheet } from "../ui.tsx";
import type { MapCapabilities, MapHandle, MapMode, PickedFeature } from "./MapCanvas.tsx";
import { duration } from "./Risk.tsx";

const MapCanvas = lazy(() => import("./MapCanvas.tsx"));
const modeLabels: Record<MapMode, TextKey> = { topo: "mapModeTopo", terrain: "mapModeTerrain", satellite: "mapModeSatellite" };
const legendPois: PoiCategory[] = ["fuel", "water", "medical", "settlement", "sacred", "viewpoint", "camp"];
const legendLines: { key: TextKey; color: string; dash?: boolean; area?: boolean }[] = [
  { key: "mapRoute", color: overlayColors.route },
  { key: "riskSegment", color: overlayColors.risk },
  { key: "fuelGap", color: overlayColors.fuel, dash: true },
  { key: "coverageGap", color: overlayColors.coverage, dash: true },
  { key: "poi_cliff", color: poiStyles.cliff.color, dash: true },
  { key: "poi_permit", color: poiStyles.permit.color, dash: true, area: true },
  { key: "poi_salt_flat", color: poiStyles.salt_flat.color, area: true },
  { key: "confirmedPoint", color: overlayColors.confirmed },
  { key: "predictedZone", color: overlayColors.predicted, area: true },
  { key: "mapObservedCovered", color: OBSERVED_COLORS.covered },
  { key: "mapObservedNoSignal", color: OBSERVED_COLORS.no_signal, dash: true },
];

export function MapScreen({ t, language, result, tracking, simulator, places, labels, observed }: {
  t: Translate; language: Language; result: Assessment | null; tracking: CheckInState; simulator: boolean;
  kbPlaces: readonly AskKbPlace[]; places: readonly PlaceChoice[]; labels: { from: string; to: string };
  /** Roads whose coverage this phone measured. */
  observed: ObservedSummary["features"] | null;
}) {
  const [mode, setMode] = useState<MapMode>("terrain");
  const [capabilities, setCapabilities] = useState<MapCapabilities | null>(null);
  const [picked, setPicked] = useState<PickedFeature | null>(null);
  const [bearing, setBearing] = useState(0);
  const [following, setFollowing] = useState(false);
  const [legend, setLegend] = useState(false);
  const [archive, setArchive] = useState<File | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const handle = useRef<MapHandle | null>(null);
  const segments = result?.segments;
  const overlays = useMemo(() => mapOverlays(segments ?? [], tracking), [segments, tracking]);
  const modes = capabilities?.modes ?? ["topo"];
  const shownMode = modes.includes(mode) ? mode : modes.includes("terrain") ? "terrain" : "topo";
  const nodes = result ? readNodes([...(segments ?? [])].flatMap(segment => segment.id.split("-"))) : [];
  const name = (node: string | undefined) => places.find(place => place.node === node)?.name ?? null;

  return <div className="map-screen" data-page-map>
    <Suspense fallback={<div className="map-placeholder" role="status">{t("mapLoading")}</div>}>
      <MapCanvas archive={archive} overlays={overlays} observed={observed} t={t} language={language} mode={shownMode} handle={handle}
        onCapabilities={setCapabilities} onPick={setPicked} onBearing={setBearing} onFollow={setFollowing} />
    </Suspense>
    <div className="map-top">
      {result ? <button type="button" className="map-route-chip" onClick={() => handle.current?.fitRoute()}>
        <span className={`level-light`} style={{ borderColor: `var(--level-${result.level === "insufficient_data" ? "insufficient" : result.level})`, background: `var(--level-${result.level === "insufficient_data" ? "insufficient" : result.level})` }} aria-hidden="true" />
        <span>{labels.from || (name(nodes[0]) ?? t("startPoint"))} → {labels.to || (name(nodes.at(-1)) ?? t("destination"))}</span>
      </button> : <span className="map-route-chip"><Icon icon={RouteIcon} /><span>{t("mapNoRoute")}</span></span>}
      {modes.length > 1 && <div className="map-layers" role="group" aria-label={t("mapLayers")}>
        {modes.map(entry => <button key={entry} type="button" aria-pressed={shownMode === entry} onClick={() => setMode(entry)}>{t(modeLabels[entry])}</button>)}
      </div>}
    </div>
    <div className="fab-stack map-fabs">
      <button type="button" className="fab" aria-label={t("mapCompass")} onClick={() => handle.current?.resetNorth()}>
        <span style={{ display: "grid", transform: `rotate(${-bearing}deg)`, transition: "transform 120ms" }}><Icon icon={Navigation} /></span>
      </button>
      <button type="button" className="fab" aria-pressed={following} aria-label={t("mapFollow")} onClick={() => handle.current?.locate()}>
        <Icon icon={LocateFixed} />
      </button>
      {result && <button type="button" className="fab" aria-label={t("mapFitRoute")} onClick={() => handle.current?.fitRoute()}><Icon icon={Maximize} /></button>}
      <button type="button" className="fab" aria-label={t("mapLegend")} onClick={() => setLegend(true)}><Icon icon={Layers} /></button>
    </div>
    <div className="map-bottom">
      {picked && <div className="map-info" role="status">
        <div className="row">
          {picked.category !== "route" && <PoiBadge category={picked.category} small />}
          <h2>{picked.name ?? t(picked.category === "route" ? "mapRoute" : poiStyles[picked.category].label)}</h2>
          <span className="spacer" />
          <button type="button" className="icon-button" aria-label={t("close")} onClick={() => setPicked(null)}><Icon icon={X} /></button>
        </div>
        {picked.category !== "route" && <p className="muted">{t(poiStyles[picked.category].label)}{picked.status ? ` · ${picked.status}` : ""}</p>}
        {picked.source && <p className="small muted">{t("sourceIs", { source: picked.source })}</p>}
      </div>}
      {!picked && (result || tracking.zone || tracking.point) && <div className="map-info">
        {result && <strong>{t(levelLabels[result.level])} · {result.distanceKm === null ? t("unknown") : t("km", { value: result.distanceKm })} · {duration(t, result.driveMin)}</strong>}
        {result?.segments.some(segment => segment.coverageGap) && <p className="small muted">{t("mapCoverageNote")}</p>}
        {tracking.zone && <p className="small">{t("predictionNote")}{simulator && ` · ${t("demoZone")}`}</p>}
        {tracking.point && <p className="small">{t("confirmedPoint")}: {formatTripTime(tracking.point.at)}</p>}
      </div>}
      {capabilities && <button type="button" className="map-attribution" data-map-attribution onClick={() => setLegend(true)}>
        {capabilities.visibleAttribution[shownMode].join(" · ")}
      </button>}
    </div>
    {legend && <Sheet title={t("mapLegend")} onClose={() => setLegend(false)} closeLabel={t("close")}>
      <h3>{t("mapLegendPlaces")}</h3>
      <ul className="legend-grid">{legendPois.map(category => <li key={category}><PoiBadge category={category} small />{t(poiStyles[category].label)}</li>)}</ul>
      <h3>{t("mapLegendLines")}</h3>
      <ul className="legend-grid">{legendLines.map(line => <li key={line.key}>
        <span className={line.area ? "legend-swatch" : "legend-swatch legend-line"} style={{
          background: line.area ? `${line.color}55` : line.dash ? `repeating-linear-gradient(90deg, ${line.color} 0 7px, transparent 7px 11px)` : line.color,
          border: line.area ? `2px ${line.dash ? "dashed" : "solid"} ${line.color}` : undefined,
        }} />{t(line.key)}</li>)}</ul>
      <p className="muted" style={{ marginTop: 12 }}>{t("mapCoverageNote")}</p>
      <h3>{t("mapAttributionTitle")}</h3>
      {capabilities?.attribution.map(text => <p key={text} className="small">{text}</p>)}
      {capabilities?.notices.map(text => <p key={text} className="small muted">{text}</p>)}
      <p className="small muted">{t("mapIconsCredit")}</p>
      <p className="small muted">{t("dataDate")}: {capabilities?.dataDate ?? t("dateNotStated")}</p>
      <input ref={file} className="visually-hidden" type="file" accept=".pmtiles" tabIndex={-1} aria-label={t("attachMap")}
        onChange={event => {
          const chosen = event.currentTarget.files?.[0];
          if (chosen) setArchive(chosen);
          event.currentTarget.value = "";
        }} />
      <button type="button" className="secondary wide" style={{ marginTop: 12 }} onClick={() => file.current?.click()}>
        <Icon icon={FolderOpen} />{t("attachMap")}
      </button>
    </Sheet>}
  </div>;
}
