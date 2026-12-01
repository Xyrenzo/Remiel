// Worker side of the offline engine: owns the road graph (66 MB unpacked for Mangystau) so parsing,
// routing and `safetrip assess/ask` never block the UI thread. Pure message handling; the worker entry
// (engine-worker.ts) and the tests drive it.
import type { EmbeddingPurpose } from "@remiel/contracts/ai-runtime";
import type { DenseIndex } from "@remiel/ai";
import { askOffline } from "./assistant.ts";
import type { Answer, Question } from "./assistant.ts";
import { readBundledGraph } from "./bundled-graph.ts";
import { applyObservations } from "./observed.ts";
import type { ObservedSummary } from "./observed.ts";
import type { SignalSample } from "@remiel/coverage";
import { assessInput, demoSearchEvidence, loadRegion, routePreview, serverZoneLines } from "./engine.ts";
import type { AssessOptions, Region, RegionData, RoutePreview } from "./engine.ts";
import { nearestNode, placeChoices } from "./places.ts";
import type { PlaceChoice, SnappedPoint } from "./places.ts";
import type { Language } from "../i18n/index.ts";
import type { Assessment, LonLat, TripInput } from "./trip.ts";
import type { CheckInState } from "./check-in.ts";

export interface RegionInfo {
  kind: Region["kind"];
  nodes: number;
  edges: number;
  fingerprint: string;
  dataDate: string | null;
}

export interface EngineSetup {
  catalogueCsv: string;
  data: RegionData;
}

export type EngineRequest =
  | { method: "loadBundled"; url: string; setup: EngineSetup }
  | { method: "loadSource"; source: string; kind: Region["kind"]; setup: EngineSetup }
  | { method: "assess"; input: TripInput; routeId: string | null; options?: AssessOptions }
  | { method: "ask"; question: Question; trip: TripInput; dense?: { modelId: string; dimensions: number; denseIndex?: DenseIndex } }
  | { method: "preview"; input: TripInput; routeId: string | null }
  | { method: "observe"; samples: SignalSample[]; now: number }
  | { method: "nearest"; at: LonLat }
  | { method: "places"; language: Language }
  | { method: "demoSearch"; input: TripInput; alertAt: string }
  | { method: "zoneLines"; intervals: { edge_id: string; from_m: number; to_m: number; priority?: 1 | 2 | 3 }[] };

export interface EngineResults {
  loadBundled: RegionInfo;
  loadSource: RegionInfo;
  assess: Assessment;
  ask: Answer;
  preview: RoutePreview | null;
  observe: ObservedSummary;
  nearest: SnappedPoint | null;
  places: PlaceChoice[];
  demoSearch: Pick<CheckInState, "point" | "zone"> | null;
  zoneLines: ReturnType<typeof serverZoneLines>;
}

/** Requests from the worker to the page: only the native embedder lives on the page. */
export interface EmbedCall {
  texts: readonly string[];
  purpose: EmbeddingPurpose;
}

export function regionInfo(region: Region): RegionInfo {
  return {
    kind: region.kind, nodes: region.graph.nodes.size, edges: region.graph.edges.length,
    fingerprint: String(region.graph.fingerprint ?? ""), dataDate: region.dataDate,
  };
}

export function createEngineHost(embed: (call: EmbedCall) => Promise<readonly Float32Array[]>, load: typeof fetch = fetch) {
  let region: Region | undefined;
  let bundled: Region | undefined;
  /** The loaded region with the phone's signal observations applied; null without observations. */
  let observed: Region | null = null;
  let data: EngineSetup["data"] = {};
  const current = () => {
    if (!region) throw new Error("Road data is not loaded yet");
    return observed ?? region;
  };

  async function handle(request: EngineRequest): Promise<EngineResults[keyof EngineResults]> {
    if (request.method === "loadBundled" || request.method === "loadSource") {
      observed = null;
      data = request.setup.data;
    }
    switch (request.method) {
      case "observe": {
        if (!region) throw new Error("Road data is not loaded yet");
        const applied = applyObservations(region, request.samples, request.now, data);
        observed = applied.region;
        return applied.summary;
      }
      case "loadBundled": {
        if (!bundled) {
          const graph = await readBundledGraph(request.url, load);
          bundled = loadRegion(graph, request.setup.catalogueCsv, "bundled", request.setup.data);
        }
        region = bundled;
        return regionInfo(region);
      }
      case "loadSource":
        region = loadRegion(request.source, request.setup.catalogueCsv, request.kind, request.setup.data);
        return regionInfo(region);
      case "assess":
        return assessInput(request.input, current(), request.routeId, request.options);
      case "ask": {
        const dense = request.dense && {
          embedder: {
            modelId: request.dense.modelId, dimensions: request.dense.dimensions,
            load: async () => {}, dispose: async () => {},
            embed: (texts: readonly string[], purpose: EmbeddingPurpose) => embed({ texts, purpose }),
          },
          ...(request.dense.denseIndex && { denseIndex: request.dense.denseIndex }),
        };
        return askOffline(request.question, request.trip, current(), dense);
      }
      case "preview":
        return routePreview(request.input, current(), request.routeId);
      case "nearest":
        return nearestNode(current(), request.at);
      case "places":
        return region ? placeChoices(region, request.language) : [];
      case "demoSearch":
        return demoSearchEvidence(current(), request.input, request.alertAt);
      case "zoneLines":
        return serverZoneLines(current(), request.intervals);
    }
  }
  return { handle };
}
