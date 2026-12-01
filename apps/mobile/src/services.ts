import catalogueCsv from "../../../data/mitigations.csv?raw";
import competitionJson from "../../../config/competition.json?raw";
import featuresJson from "../../../config/features.json?raw";
import geoManifestJson from "../../../data/manifests/geo.json?raw";
import navigationConfig from "../../../config/navigation.json?raw";
import turnRestrictions from "../../../data/geo/turn_restrictions.json?raw";
import sampleRecording from "./data/obd-replay.synthetic.jsonl?raw";
import type { AskKbPlace } from "@remiel/ai";
import { agentRuntimeChoice, composeSms, nativeAi, obdPort, readSignal, readVehicle, signalPort } from "./bridge.ts";
import type { AgentRuntimeChoice, ObdPort, SignalPort } from "./bridge.ts";
import type { NativeAi } from "./domain/native-ai.ts";
import type { Answer, Question } from "./domain/assistant.ts";
import type { CheckInProvider, CheckInState } from "./domain/check-in.ts";
import { createEngineClient } from "./domain/engine-client.ts";
import type { EngineSetup, RegionInfo } from "./domain/engine-host.ts";
import type { ObservedSummary } from "./domain/observed.ts";
import type { SignalSample } from "@remiel/coverage";
import type { AssessOptions, RoutePreview } from "./domain/engine.ts";
import type { PlaceChoice, SnappedPoint } from "./domain/places.ts";
import type { Language } from "./i18n/index.ts";
import type { Assessment, LonLat, TripInput } from "./domain/trip.ts";
import type { NetworkSample, VehicleReading } from "./domain/telemetry.ts";

export type { CheckInProvider, CheckInRegistration } from "./domain/check-in.ts";
export type { RegionInfo } from "./domain/engine-host.ts";

// UI-facing ports: browsers and tests can replace any of them through `window.remielMobileServices`.
export interface MobileServices {
  /** Loads the packaged Mangystau road graph (in the engine worker). Works offline. */
  loadRegion(): Promise<RegionInfo>;
  /** Developer: replaces the road graph used by the planner and the assistant. Rejects an unusable file. */
  loadRoadGraph(source: string): Promise<RegionInfo>;
  /** The loaded road graph, or null while it loads. */
  region(): RegionInfo | null;
  /** Start and destination choices: KB places that name a node of the loaded graph. */
  places(language: Language): Promise<PlaceChoice[]>;
  /** Records of the packaged knowledge base (data/kb/places.jsonl). */
  kbPlaces(): readonly AskKbPlace[];
  /** The road node nearest to a position (GPS start). */
  nearest(at: LonLat): Promise<SnappedPoint | null>;
  assess(input: TripInput, routeId: string | null, options?: AssessOptions): Promise<Assessment>;
  /** Route geometry and arrival time for the weather lookup; null when the route is unknown. */
  preview(input: TripInput): Promise<RoutePreview | null>;
  /** Applies the phone's signal log to the app's copy of the road graph. */
  observe(samples: SignalSample[]): Promise<ObservedSummary>;
  /** The traveller's own API key for online answers. */
  /** APK only: coverage readings and the trip service's signal log. */
  signal?: SignalPort;
  ask(question: Question, trip: TripInput): Promise<Answer>;
  /** Synthetic OBD recording made with the package simulator (developer replay). */
  sampleRecording(): Promise<string>;
  /** APK only, behind the `vehicle.obd` flag. */
  obd?: ObdPort;
  composeSms(body: string): Promise<boolean>;
  /** Developer in-app check-in simulator: a simulated fix and reachable zone. */
  demoSearch(input: TripInput, alertAt: string): Promise<Pick<CheckInState, "point" | "zone"> | null>;
  /** The server's search zone as map lines, drawn with the phone's regional graph. */
  zoneLines(intervals: NonNullable<CheckInState["serverZone"]>["intervals"]): Promise<{ ranked: { line: [number, number][]; priority: 1 | 2 | 3 }[]; missing: number }>;
  readVehicle?: () => Promise<VehicleReading | null>;
  readSignal?: () => Promise<NetworkSample | null>;
  checkIn?: CheckInProvider;
  /** APK only. */
  ai?: NativeAi;
  /** APK only. */
  agentRuntime?: AgentRuntimeChoice;
}

// The knowledge base is packaged when data/kb/places.jsonl exists at build time. Without it the
// assistant refuses place questions.
const knowledge = import.meta.glob<string>("../../../data/kb/places.jsonl", {
  query: "?raw", import: "default", eager: true,
});
const placesJsonl = Object.values(knowledge)[0] ?? "";

function parseKb(text: string): AskKbPlace[] {
  return text.split(/\r?\n/).flatMap(line => {
    if (!line.trim()) return [];
    try {
      const value = JSON.parse(line) as AskKbPlace;
      return value && typeof value === "object" && typeof value.id === "string" ? [value] : [];
    } catch {
      return [];
    }
  });
}

const setup: EngineSetup = {
  catalogueCsv,
  data: {
    placesJsonl,
    competition: JSON.parse(competitionJson) as { missingPolicy: "literal" | "kleene" },
    dataDate: (JSON.parse(geoManifestJson) as { data_date: string }).data_date,
    navigation: {
      applyTurnRestrictions: JSON.parse(navigationConfig).applyTurnRestrictions === true,
      turnRestrictions: JSON.parse(turnRestrictions) as unknown,
    },
  },
};

export function createMobileServices(): MobileServices {
  const engine = createEngineClient();
  const kb = parseKb(placesJsonl);
  let region: RegionInfo | null = null;
  const ai = nativeAi();
  const features = JSON.parse(featuresJson) as { "vehicle.obd"?: boolean };
  return {
    async loadRegion() {
      region = await engine.call({ method: "loadBundled", url: bundledAsset("data/mangystau-roads.gzbin").href, setup });
      return region;
    },
    async loadRoadGraph(source) {
      region = await engine.call({ method: "loadSource", source, kind: "imported", setup });
      return region;
    },
    region: () => region,
    places: language => engine.call({ method: "places", language }),
    kbPlaces: () => kb,
    nearest: at => engine.call({ method: "nearest", at }),
    assess: (input, routeId, options) => engine.call({ method: "assess", input, routeId, ...(options && { options }) }),
    preview: input => engine.call({ method: "preview", input, routeId: null }),
    observe: samples => engine.call({ method: "observe", samples, now: Date.now() }),
    signal: signalPort(),
    ask: async (question, trip) => {
      const dense = await ai?.dense(kb);
      engine.useEmbedder(dense);
      return engine.call({
        method: "ask", question, trip,
        ...(dense && { dense: {
          modelId: dense.embedder.modelId, dimensions: dense.embedder.dimensions,
          ...(dense.denseIndex && { denseIndex: dense.denseIndex }),
        } }),
      });
    },
    ai,
    agentRuntime: agentRuntimeChoice(),
    sampleRecording: async () => sampleRecording,
    obd: features["vehicle.obd"] ? obdPort() : undefined,
    composeSms,
    demoSearch: (input, alertAt) => engine.call({ method: "demoSearch", input, alertAt }),
    zoneLines: intervals => engine.call({ method: "zoneLines", intervals }),
    readSignal,
    readVehicle,
    ...window.remielMobileServices,
  };
}

declare global {
  interface Window {
    remielMobileServices?: Partial<MobileServices>;
  }
}

export function bundledAsset(path: string): URL {
  return new URL(path, new URL(import.meta.env.BASE_URL, document.baseURI));
}
