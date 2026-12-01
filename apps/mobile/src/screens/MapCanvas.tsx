/// <reference types="vite/client" />
import { useEffect, useRef, useState } from "react";
import * as maplibre from "maplibre-gl";
// MapLibre 6 loads its worker from a sibling file that Vite does not emit; bundle it explicitly.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FilterSpecification, GeoJSONSource, LayerSpecification, MapGeoJSONFeature, StyleSpecification } from "maplibre-gl";
import { layers as protomapsLayers, LIGHT } from "@protomaps/basemaps";
import { Capacitor } from "@capacitor/core";
import { FetchSource, FileSource, PMTiles, Protocol } from "pmtiles";
import type { Language, Translate } from "../i18n/index.ts";
import { OBSERVED_COLORS, overlayColors, ZONE_PRIORITY_COLORS } from "../domain/map.ts";
import type { ObservedSummary } from "../domain/observed.ts";
import type { mapOverlays } from "../domain/map.ts";
import { glyph, poiStyles } from "../domain/poi.ts";
import type { PoiCategory } from "../domain/poi.ts";
import { bundledAsset } from "../services.ts";
import "maplibre-gl/dist/maplibre-gl.css";

maplibre.setWorkerUrl(workerUrl);

type Overlays = ReturnType<typeof mapOverlays>;
export type MapMode = "topo" | "terrain" | "satellite";
export interface MapCapabilities {
  modes: MapMode[];
  attribution: string[];
  /** Attribution of the sources each mode shows (basemap data first). */
  visibleAttribution: Record<MapMode, string[]>;
  notices: string[];
  dataDate: string | null;
}
export interface PickedFeature {
  category: PoiCategory | "route";
  name: string | null;
  source: string | null;
  status: string | null;
}
export interface MapHandle {
  locate(): void;
  resetNorth(): void;
  fitRoute(): void;
}

const ARCHIVES = {
  base: "mangystau.pmtiles", hillshade: "mangystau-hillshade.pmtiles",
  contours: "mangystau-contours.pmtiles", satellite: "mangystau-satellite-2016.pmtiles",
} as const;
const TERRAIN_LAYERS = ["terrain-shade", "contour-lines", "contour-labels"];
const SATELLITE_HIDES = ["landcover", "landuse", "water-fill", "terrain-shade", "contour-lines", "contour-labels"];
const MODE_SOURCES: Record<MapMode, string[]> = {
  topo: ["base"], terrain: ["base", "hillshade", "contours"], satellite: ["base", "satellite"],
};
const POI_CATEGORIES: PoiCategory[] = ["fuel", "water", "medical", "settlement", "sacred", "viewpoint", "camp"];

const noObserved: ObservedSummary["features"] = { type: "FeatureCollection", features: [] };
const nativeTiles = Capacitor.isNativePlatform();
const archiveUrl = (name: string) => nativeTiles
  ? new URL(`/_tiles/${name}`, window.location.origin).href
  : bundledAsset(`tiles/${name}`).href;

let packagedList: Promise<string[]> | undefined;
/** Names of the archives packaged with this build (tiles/archives.json). */
function packagedArchives(): Promise<string[]> {
  return packagedList ??= fetch(bundledAsset("tiles/archives.json"))
    .then(async response => {
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) return [];
      const body = await response.json() as { archives?: { name?: unknown }[] };
      return (body.archives ?? []).flatMap(entry => typeof entry.name === "string" ? [entry.name] : []);
    }).catch(() => []);
}

async function loadStyle(): Promise<StyleSpecification | null> {
  try {
    const response = await fetch(bundledAsset("map/style-topo.json"));
    if (!response.ok || response.headers.get("content-type")?.includes("text/html")) return null;
    return await response.json() as StyleSpecification;
  } catch {
    return null;
  }
}

/** Without the topographic style: the Protomaps light flavour, tracks and paths emphasised. */
function fallbackStyle(): StyleSpecification {
  const base = protomapsLayers("base", LIGHT).filter(layer =>
    layer.type !== "symbol" && !("paint" in layer && layer.paint && "fill-pattern" in layer.paint));
  return {
    version: 8,
    sources: { base: { type: "vector", url: `pmtiles://${ARCHIVES.base}`, attribution: "© OpenStreetMap contributors · Protomaps" } },
    layers: [
      ...base,
      { id: "tracks-emphasis", type: "line", source: "base", "source-layer": "roads",
        filter: ["in", ["get", "kind"], ["literal", ["path", "track"]]] as FilterSpecification,
        paint: { "line-color": "#8a5a2b", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 14, 2.4], "line-dasharray": [3, 1.5] } },
    ],
  };
}

const stripHtml = (text: string) => text.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function markerImage(category: PoiCategory, size = 30, ratio = 2): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size * ratio;
    const context = canvas.getContext("2d");
    if (!context) return reject(new Error("no canvas"));
    const center = size * ratio / 2;
    context.beginPath();
    context.arc(center, center, center - ratio, 0, Math.PI * 2);
    context.fillStyle = poiStyles[category].color;
    context.fill();
    context.lineWidth = 2 * ratio;
    context.strokeStyle = "#ffffff";
    context.stroke();
    const image = new Image();
    image.onload = () => {
      const inner = size * ratio * 0.56;
      context.drawImage(image, center - inner / 2, center - inner / 2, inner, inner);
      resolve(context.getImageData(0, 0, canvas.width, canvas.height));
    };
    image.onerror = () => resolve(context.getImageData(0, 0, canvas.width, canvas.height));
    const svg = glyph(category).replace(/(width|height)="15"/g, '$1="60"');
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function overlayLayers(language: Language): LayerSpecification[] {
  const name = ["coalesce", ["get", `name_${language}`], ["get", "name"]] as unknown as string;
  return [
    { id: "remiel-salt-flat", type: "fill", source: "remiel-areas", filter: ["==", ["get", "cat"], "salt_flat"],
      paint: { "fill-color": poiStyles.salt_flat.color, "fill-opacity": 0.28 } },
    { id: "remiel-salt-flat-line", type: "line", source: "remiel-areas", filter: ["==", ["get", "cat"], "salt_flat"],
      paint: { "line-color": poiStyles.salt_flat.color, "line-width": 1.2, "line-dasharray": [1, 1.2] } },
    { id: "remiel-permit", type: "fill", source: "remiel-areas", filter: ["==", ["get", "cat"], "permit"],
      paint: { "fill-color": poiStyles.permit.color, "fill-opacity": 0.04 } },
    { id: "remiel-permit-line", type: "line", source: "remiel-areas", filter: ["==", ["get", "cat"], "permit"],
      paint: { "line-color": poiStyles.permit.color, "line-width": 1.4, "line-dasharray": [4, 2], "line-opacity": 0.6 } },
    { id: "remiel-cliff", type: "line", source: "remiel-areas", filter: ["==", ["get", "cat"], "cliff"], minzoom: 8,
      paint: { "line-color": poiStyles.cliff.color, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.2, 14, 3.5], "line-dasharray": [1, 0.8] } },
    // Search zone by priority: they differ in width, dash and lightness as well as hue (dispatcher page too).
    // Priority 3 thin and dashed, priority 2 amber with a white casing; priority 1 is drawn above the route below.
    { id: "remiel-zone-p3", type: "line", source: "remiel-overlays",
      filter: ["all", ["==", ["get", "role"], "predicted"], ["==", ["geometry-type"], "LineString"], ["==", ["coalesce", ["get", "priority"], 3], 3]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ZONE_PRIORITY_COLORS[3], "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.2, 14, 2.6], "line-dasharray": [2, 1.6], "line-opacity": 0.85 } },
    { id: "remiel-zone-p2-casing", type: "line", source: "remiel-overlays",
      filter: ["all", ["==", ["get", "role"], "predicted"], ["==", ["geometry-type"], "LineString"], ["==", ["get", "priority"], 2]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 4.5, 14, 9] } },
    { id: "remiel-zone-p2", type: "line", source: "remiel-overlays",
      filter: ["all", ["==", ["get", "role"], "predicted"], ["==", ["geometry-type"], "LineString"], ["==", ["get", "priority"], 2]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ZONE_PRIORITY_COLORS[2], "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.6, 14, 5.5] } },
    { id: "remiel-zone-fill", type: "fill", source: "remiel-overlays",
      filter: ["all", ["==", ["get", "role"], "predicted"], ["==", ["geometry-type"], "Polygon"]],
      paint: { "fill-color": overlayColors.predicted, "fill-opacity": 0.17 } },
    { id: "remiel-route-casing", type: "line", source: "remiel-overlays", filter: ["in", ["get", "role"], ["literal", ["route", "risk"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 6, 14, 11] } },
    { id: "remiel-route", type: "line", source: "remiel-overlays", filter: ["in", ["get", "role"], ["literal", ["route", "risk"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["match", ["get", "role"], "risk", overlayColors.risk, overlayColors.route],
        "line-width": ["interpolate", ["linear"], ["zoom"], 6, 3.5, 14, 7] } },
    { id: "remiel-observed-covered", type: "line", source: "remiel-observed", filter: ["==", ["get", "state"], "covered"],
      paint: { "line-color": OBSERVED_COLORS.covered, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2, 14, 4], "line-offset": -4 } },
    { id: "remiel-observed-silent", type: "line", source: "remiel-observed", filter: ["==", ["get", "state"], "no_signal"],
      paint: { "line-color": OBSERVED_COLORS.no_signal, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 14, 5],
        "line-offset": -4, "line-dasharray": [1.2, 1] } },
    { id: "remiel-fuel", type: "line", source: "remiel-overlays", filter: ["==", ["get", "role"], "fuel"],
      paint: { "line-color": overlayColors.fuel, "line-width": 3, "line-offset": 7, "line-dasharray": [2, 1] } },
    { id: "remiel-pois", type: "symbol", source: "remiel-pois",
      filter: ["any", ["<=", ["get", "rank"], 1], [">=", ["zoom"], 9]] as FilterSpecification,
      layout: {
        "icon-image": ["concat", "poi-", ["get", "cat"]], "icon-size": ["interpolate", ["linear"], ["zoom"], 7, 0.7, 12, 1],
        "icon-allow-overlap": false, "icon-padding": 1, "symbol-sort-key": ["get", "rank"],
        "text-field": ["step", ["zoom"], "", 10, name], "text-font": ["sans-serif"], "text-size": 11,
        "text-offset": [0, 1.3], "text-anchor": "top", "text-optional": true, "text-max-width": 9,
      },
      paint: { "text-color": "#1b1f1d", "text-halo-color": "#ffffff", "text-halo-width": 1.4 } },
    { id: "remiel-zone-p1-casing", type: "line", source: "remiel-overlays",
      filter: ["all", ["==", ["get", "role"], "predicted"], ["==", ["geometry-type"], "LineString"], ["==", ["get", "priority"], 1]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 8, 14, 15] } },
    { id: "remiel-zone-p1", type: "line", source: "remiel-overlays",
      filter: ["all", ["==", ["get", "role"], "predicted"], ["==", ["geometry-type"], "LineString"], ["==", ["get", "priority"], 1]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ZONE_PRIORITY_COLORS[1], "line-width": ["interpolate", ["linear"], ["zoom"], 6, 4.5, 14, 9] } },
    { id: "remiel-confirmed", type: "circle", source: "remiel-overlays", filter: ["==", ["get", "role"], "confirmed"],
      paint: { "circle-color": overlayColors.confirmed, "circle-radius": 8, "circle-stroke-color": "#fff", "circle-stroke-width": 3 } },
    { id: "remiel-ends", type: "circle", source: "remiel-ends",
      paint: { "circle-color": ["match", ["get", "end"], "from", "#0e5c51", "#b86e12"], "circle-radius": 8,
        "circle-stroke-color": "#fff", "circle-stroke-width": 3 } },
  ];
}

function boundsOf(overlays: Overlays): maplibre.LngLatBounds | null {
  const bounds = new maplibre.LngLatBounds();
  for (const { geometry } of overlays.features) {
    const points = geometry.type === "Point" ? [geometry.coordinates]
      : geometry.type === "Polygon" ? geometry.coordinates.flat() : geometry.coordinates;
    for (const point of points) bounds.extend([point[0]!, point[1]!]);
  }
  return bounds.isEmpty() ? null : bounds;
}

function endsOf(overlays: Overlays) {
  const lines = overlays.features.filter(feature => feature.properties.role === "route" || feature.properties.role === "risk")
    .map(feature => feature.geometry.coordinates as number[][]);
  const first = lines[0]?.[0];
  const last = lines.at(-1)?.at(-1);
  return {
    type: "FeatureCollection" as const,
    features: [first && { end: "from", point: first }, last && { end: "to", point: last }].flatMap(entry => entry ? [{
      type: "Feature" as const, properties: { end: entry.end }, geometry: { type: "Point" as const, coordinates: entry.point },
    }] : []),
  };
}

export default function MapCanvas({ archive, overlays, observed, t, language, mode, onCapabilities, onPick, onBearing, onFollow, handle }: {
  archive: File | null; overlays: Overlays; observed: ObservedSummary["features"] | null; t: Translate; language: Language; mode: MapMode;
  onCapabilities: (capabilities: MapCapabilities) => void; onPick: (feature: PickedFeature | null) => void;
  onBearing: (bearing: number) => void; onFollow: (following: boolean) => void; handle: { current: MapHandle | null };
}) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<maplibre.Map | null>(null);
  const geolocate = useRef<maplibre.GeolocateControl | null>(null);
  const currentOverlays = useRef(overlays);
  const currentMode = useRef(mode);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "failed">("loading");
  currentOverlays.current = overlays;
  currentMode.current = mode;
  const currentObserved = useRef(observed);
  currentObserved.current = observed;

  function applyMode(map: maplibre.Map, next: MapMode) {
    const set = (id: string, visible: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    };
    for (const id of TERRAIN_LAYERS) set(id, next === "terrain");
    if (map.getLayer("satellite-imagery")) {
      set("satellite-imagery", next === "satellite");
      for (const id of SATELLITE_HIDES) if (next === "satellite") set(id, false);
      if (next !== "satellite") for (const id of ["landcover", "landuse", "water-fill"]) set(id, true);
    }
  }

  useEffect(() => {
    let active = true;
    let map: maplibre.Map | undefined;
    let protocolInstalled = false;
    setState("loading");

    async function initialize() {
      const protocol = new Protocol();
      const sparse = new Set<string>();
      let style: StyleSpecification;
      let date: string | null = null;
      try {
        const [loaded, packaged] = await Promise.all([loadStyle(), packagedArchives()]);
        style = structuredClone(loaded ?? fallbackStyle());
        const available = new Set(packaged);
        if (!packaged.length && !nativeTiles && !archive) available.add(ARCHIVES.base);
        // Point each pmtiles:// source at a packaged archive; drop sources (and their layers) that are not packaged.
        for (const [id, source] of Object.entries(style.sources)) {
          const url = "url" in source && typeof source.url === "string" ? source.url : "";
          if (!url.startsWith("pmtiles://")) continue;
          const name = url.slice("pmtiles://".length);
          if (archive && name === ARCHIVES.base) {
            const pmtiles = new PMTiles(new FileSource(new File([archive], "remiel-user.pmtiles")));
            protocol.add(pmtiles);
            (source as { url: string }).url = "pmtiles://remiel-user.pmtiles";
            continue;
          }
          if (!available.has(name)) {
            delete style.sources[id];
            style.layers = style.layers.filter(layer => !("source" in layer) || layer.source !== id);
            continue;
          }
          const full = archiveUrl(name);
          const pmtiles = new PMTiles(new FetchSource(full));
          protocol.add(pmtiles);
          if (name !== ARCHIVES.base) sparse.add(full);
          if (name === ARCHIVES.base) {
            const metadata = await pmtiles.getMetadata().catch(() => null) as Record<string, unknown> | null;
            const stamp = metadata?.["planetiler:osm:osmosisreplicationtime"] ?? metadata?.["planetiler:buildtime"];
            date = typeof stamp === "string" ? stamp.slice(0, 10) : null;
          }
          (source as { url: string }).url = `pmtiles://${full}`;
        }
        // Remiel's own markers replace the style's generic orientation points.
        style.layers = style.layers.filter(layer => !layer.id.startsWith("orientation-"));
        if (style.sources.orientation) delete style.sources.orientation;
        if (!Object.keys(style.sources).some(id => id === "base")) throw new Error("no basemap");
      } catch {
        if (active) setState("invalid");
        return;
      }
      if (!active || !container.current) return;
      const has = (id: string) => style.layers.some(layer => layer.id === id);
      const modes: MapMode[] = ["topo"];
      if (TERRAIN_LAYERS.some(has)) modes.push("terrain");
      if (has("satellite-imagery")) modes.push("satellite");
      const metadata = (style as { metadata?: Record<string, unknown> }).metadata ?? {};
      const notice = metadata["remiel:copernicus-distribution-notice"];
      const attributionOf = (ids: readonly string[]) => [...new Set(ids.flatMap(id => {
        const source = style.sources[id];
        return source && "attribution" in source && typeof source.attribution === "string" ? [stripHtml(source.attribution)] : [];
      }))];
      onCapabilities({
        modes, dataDate: date,
        attribution: attributionOf(Object.keys(style.sources)),
        visibleAttribution: {
          topo: attributionOf(MODE_SOURCES.topo), terrain: attributionOf(MODE_SOURCES.terrain),
          satellite: attributionOf(MODE_SOURCES.satellite),
        },
        notices: typeof notice === "string" && style.sources.hillshade ? [notice] : [],
      });
      try {
        maplibre.addProtocol("pmtiles", (async (params: maplibre.RequestParameters, abort: AbortController) => {
          const result = await protocol.tile(params, abort);
          // Terrain archives are sparse at high zoom: a 404 lets MapLibre fall back to the parent tile.
          const key = params.url.replace(/^pmtiles:\/\//, "").replace(/\/\d+\/\d+\/\d+.*$/, "");
          const data = result?.data as ArrayBuffer | Uint8Array | null | undefined;
          if (sparse.has(key) && (data == null || data.byteLength === 0)) {
            throw Object.assign(new Error("Tile not found"), { status: 404 });
          }
          return result;
        }) as maplibre.AddProtocolAction);
        protocolInstalled = true;
        map = new maplibre.Map({
          container: container.current, style, center: [52.6, 43.5], zoom: 6.4, maxPitch: 0,
          attributionControl: false, renderWorldCopies: false, cancelPendingTileRequestsWhileZooming: true,
          fadeDuration: 0, maxTileCacheZoomLevels: 3,
        });
        const ready = map;
        instance.current = ready;
        // Diagnostics handle for device measurements (plugins/cdp.mjs); read-only use.
        (window as { __remielMap?: maplibre.Map }).__remielMap = ready;
        ready.touchPitch.disable();
        ready.addControl(new maplibre.ScaleControl({ unit: "metric", maxWidth: 110 }), "top-left");
        const locator = new maplibre.GeolocateControl({
          positionOptions: { enableHighAccuracy: true, timeout: 20_000 }, trackUserLocation: true,
          fitBoundsOptions: { maxZoom: 13 },
        });
        geolocate.current = locator;
        ready.addControl(locator, "bottom-right");
        locator.on("trackuserlocationstart", () => onFollow(true));
        locator.on("trackuserlocationend", () => onFollow(false));
        locator.on("userlocationlostfocus", () => onFollow(false));
        ready.on("rotate", () => onBearing(ready.getBearing()));
        ready.once("load", async () => {
          if (!active) return;
          await Promise.all(POI_CATEGORIES.map(async category => {
            const image = await markerImage(category).catch(() => null);
            if (image && !ready.hasImage(`poi-${category}`)) ready.addImage(`poi-${category}`, image, { pixelRatio: 2 });
          }));
          if (!active) return;
          ready.addSource("remiel-areas", { type: "geojson", data: bundledAsset("map/areas.geojson").href });
          ready.addSource("remiel-pois", { type: "geojson", data: bundledAsset("map/pois.geojson").href });
          ready.addSource("remiel-overlays", { type: "geojson", data: currentOverlays.current });
          ready.addSource("remiel-observed", { type: "geojson", data: currentObserved.current ?? noObserved });
          ready.addSource("remiel-ends", { type: "geojson", data: endsOf(currentOverlays.current) });
          for (const layer of overlayLayers(language)) ready.addLayer(layer);
          applyMode(ready, currentMode.current);
          const bounds = boundsOf(currentOverlays.current);
          if (bounds) ready.fitBounds(bounds, { padding: { top: 90, bottom: 120, left: 40, right: 70 }, duration: 0, maxZoom: 12 });
          setState("ready");
        });
        ready.on("click", event => {
          const hits: MapGeoJSONFeature[] = ready.queryRenderedFeatures(event.point, { layers: ["remiel-pois", "remiel-cliff", "remiel-permit", "remiel-salt-flat"].filter(id => ready.getLayer(id)) });
          const hit = hits[0];
          if (!hit) return onPick(null);
          const p = hit.properties as Record<string, string | null>;
          onPick({
            category: (p.cat ?? "other") as PoiCategory, name: p[`name_${language}`] ?? p.name ?? null,
            source: p.src ?? null, status: p.status ?? null,
          });
        });
        ready.on("error", (event: maplibre.ErrorEvent) => {
          // Kept for device diagnostics (plugins/cdp.mjs); tile errors do not stop the map.
          const errors = ((window as { __remielMapErrors?: string[] }).__remielMapErrors ??= []);
          if (errors.length < 50) errors.push(`${"sourceId" in event ? String(event.sourceId) : ""} ${event.error?.message ?? ""}`);
          if (active && !ready.getSource("remiel-overlays") && !("tile" in event) && !("sourceId" in event)) setState("failed");
        });
      } catch {
        setState("failed");
      }
    }

    void initialize();
    return () => {
      active = false;
      instance.current = null;
      geolocate.current = null;
      map?.remove();
      if (protocolInstalled) maplibre.removeProtocol("pmtiles");
    };
    // The map is rebuilt only for another archive or language; overlays and mode update in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive, language]);

  useEffect(() => {
    const map = instance.current;
    if (!map?.getSource("remiel-overlays")) return;
    (map.getSource("remiel-overlays") as GeoJSONSource).setData(overlays);
    (map.getSource("remiel-ends") as GeoJSONSource).setData(endsOf(overlays));
    const bounds = boundsOf(overlays);
    if (bounds) map.fitBounds(bounds, { padding: { top: 90, bottom: 120, left: 40, right: 70 }, duration: 0, maxZoom: 12 });
  }, [overlays]);

  useEffect(() => {
    const map = instance.current;
    if (map?.isStyleLoaded()) applyMode(map, mode);
  }, [mode]);

  useEffect(() => {
    (instance.current?.getSource("remiel-observed") as GeoJSONSource | undefined)?.setData(observed ?? noObserved);
  }, [observed]);

  handle.current = {
    locate() {
      // trigger() cycles the control: off → follow my position (with heading) → off.
      geolocate.current?.trigger();
    },
    resetNorth() {
      instance.current?.easeTo({ bearing: 0, pitch: 0, duration: 300 });
    },
    fitRoute() {
      const map = instance.current;
      const bounds = boundsOf(currentOverlays.current);
      if (map && bounds) map.fitBounds(bounds, { padding: { top: 90, bottom: 120, left: 40, right: 70 }, duration: 400, maxZoom: 12 });
    },
  };

  return <div className="map-canvas-wrap">
    <div ref={container} className="map-canvas" aria-label={t("mapTitle")} data-map-state={state} role="region" />
    {state !== "ready" && <p className="map-overlay-message" role={state === "loading" ? "status" : "alert"}>
      {t(state === "loading" ? "mapLoading" : state === "invalid" ? "mapInvalid" : "mapFailure")}
    </p>}
  </div>;
}
