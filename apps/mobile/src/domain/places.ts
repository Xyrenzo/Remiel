// Start and destination choices on the regional graph: only knowledge-base records that name a node of
// the loaded graph. Nothing is geocoded or snapped here.
import type { AskKbPlace } from "@remiel/ai";
import { createNameIndex, isLiteralMatch } from "@remiel/ai/fuzzy";
import type { NameMatchKind } from "@remiel/ai/fuzzy";
import type { Region } from "./engine.ts";
import type { Language } from "../i18n/index.ts";
import { atUtcPlus5 } from "./trip.ts";
import type { LonLat, TripInput } from "./trip.ts";
import { haversineKm } from "./route-facts.ts";

export type PlaceGroup = "placesTowns" | "placesSights" | "placesServices";

export interface PlaceChoice {
  id: string;
  node: string;
  name: string;
  group: PlaceGroup;
  /** KB record type, e.g. `settlement`, `sacred_site`, `fuel_station`. */
  type: string;
  /** Other names and spellings, for search. */
  aliases: string[];
  coordinates: LonLat | null;
  /** Distance from the place to its road-graph node, metres (KB `graph.snap_distance_m`). */
  snapM: number | null;
  keyPlace: boolean;
}

const groups: Record<string, PlaceGroup> = {
  settlement: "placesTowns", sacred_site: "placesSights", natural_landmark: "placesSights",
  attraction: "placesSights", viewpoint: "placesSights", museum: "placesSights", heritage_site: "placesSights",
  protected_area: "placesSights",
};

export function placeChoices(region: Region, language: Language): PlaceChoice[] {
  type Kb = AskKbPlace & {
    type?: string; aliases?: string[]; coordinates?: number[];
    graph?: { node_id?: string; snap_distance_m?: number }; flags?: { key_place?: boolean };
  };
  return (region.places as readonly Kb[]).flatMap((place): PlaceChoice[] => {
    const node = place.graph?.node_id;
    if (!node || !region.graph.nodes.has(node)) return [];
    const name = place.names?.[language] || place.names?.ru || place.id;
    const coordinates = Array.isArray(place.coordinates) && place.coordinates.length >= 2
      ? [place.coordinates[0]!, place.coordinates[1]!] as LonLat : null;
    const names = Object.values(place.names ?? {}).filter((value): value is string => typeof value === "string");
    return [{
      id: place.id, node, name, group: groups[place.type ?? ""] ?? "placesServices", type: place.type ?? "",
      aliases: [...new Set([...names, ...(place.aliases ?? [])])], coordinates,
      snapM: typeof place.graph?.snap_distance_m === "number" ? place.graph.snap_distance_m : null,
      keyPlace: place.flags?.key_place === true,
    }];
  }).sort((a, b) => a.name.localeCompare(b.name, language) || (a.id < b.id ? -1 : 1));
}

// Name keys are built once per list of choices (one list per language) and reused on every keystroke.
const indexes = new WeakMap<readonly PlaceChoice[], ReturnType<typeof createNameIndex>>();

function nameIndex(places: readonly PlaceChoice[]) {
  let index = indexes.get(places);
  if (!index) {
    index = createNameIndex(places.map(place => ({ id: place.id, names: place.aliases })));
    indexes.set(places, index);
  }
  return index;
}

const kindOrder: Record<NameMatchKind, number> = {
  exact: 0, prefix: 1, word: 2, contains: 3, sound: 4, typo: 5, tokens: 6, similar: 7,
};
/** Guesses this much weaker than the closest one are noise. */
const GUESS_MARGIN = 0.2;
/** Weaker guesses are listed without being called the likely meaning. */
const SUGGEST_FROM = 0.55;

export interface PlaceSearch {
  places: PlaceChoice[];
  /** Set when nothing contains the typed text and one place is the likely meaning of a misspelling. */
  didYouMean: PlaceChoice | null;
}

/**
 * Places matching a query in any language or alias, tolerant of misspellings; key places and towns first when
 * the query is empty. Names that contain the typed text come first, guesses about a typo only without them.
 */
export function findPlaces(places: readonly PlaceChoice[], query: string, limit = 40): PlaceSearch {
  const byName = (a: PlaceChoice, b: PlaceChoice) => a.name.localeCompare(b.name);
  if (!/[\p{L}\p{N}]/u.test(query)) {
    const rank = (place: PlaceChoice) =>
      place.keyPlace ? 0 : place.group === "placesTowns" ? 1 : place.group === "placesSights" ? 2 : 3;
    return { places: [...places].sort((a, b) => rank(a) - rank(b) || byName(a, b)).slice(0, limit), didYouMean: null };
  }
  const byId = new Map(places.map(place => [place.id, place]));
  const found = nameIndex(places)(query).map(match => ({ match, place: byId.get(match.id)! }));
  const literal = found.filter(({ match }) => isLiteralMatch(match.kind)).sort((a, b) =>
    kindOrder[a.match.kind] - kindOrder[b.match.kind] || Number(b.place.keyPlace) - Number(a.place.keyPlace) ||
    b.match.score - a.match.score || byName(a.place, b.place));
  // `found` is already closest first.
  const guesses = found.filter(({ match }) => !isLiteralMatch(match.kind));
  const close = guesses.filter(({ match }) => match.score >= guesses[0]!.match.score - GUESS_MARGIN);
  // Text found only in the middle of a word must not bury a name that sounds like what was typed.
  const buried = literal.every(({ match }) => match.kind === "contains");
  const suggested = buried && close[0] && close[0].match.score >= SUGGEST_FROM ? close[0].place : null;
  const ordered = !literal.length ? close : suggested ? [...close, ...literal] : literal;
  return { places: ordered.slice(0, limit).map(entry => entry.place), didYouMean: suggested };
}

export function searchPlaces(places: readonly PlaceChoice[], query: string, limit = 40): PlaceChoice[] {
  return findPlaces(places, query, limit).places;
}

export interface SnappedPoint {
  node: string;
  /** Straight-line distance from the position to the road node, km. */
  km: number;
  coordinates: LonLat;
}

/**
 * The road-graph node nearest to a GPS position. Only nodes that have edges are considered; the
 * distance is reported so the app can say how far the route starts from the traveller.
 */
export function nearestNode(region: Region, at: LonLat, maxKm = 50): SnappedPoint | null {
  let best: SnappedPoint | null = null;
  const cosLat = Math.cos(at[1] * Math.PI / 180);
  let bestApprox = Infinity;
  for (const [id, node] of region.graph.nodes) {
    const point = node.coordinates;
    if (!point) continue;
    const dx = (point[0] - at[0]) * cosLat;
    const dy = point[1] - at[1];
    const approx = dx * dx + dy * dy;
    if (approx < bestApprox) {
      bestApprox = approx;
      best = { node: String(id), km: 0, coordinates: [point[0], point[1]] };
    }
  }
  if (!best) return null;
  best.km = Math.round(haversineKm(at, best.coordinates) * 10) / 10;
  return best.km <= maxKm ? best : null;
}

/** Replaces the first (`from`) or last (`to`) node of a comma-separated node list. */
export function withEndpoint(nodes: string, end: "from" | "to", node: string): string {
  const list = nodes.split(",").map(entry => entry.trim()).filter(Boolean);
  if (list.length < 2) return end === "from" ? [node, ...list.slice(-1)].join(", ") : [...list.slice(0, 1), node].join(", ");
  list[end === "from" ? 0 : list.length - 1] = node;
  return list.join(", ");
}

/**
 * Aktau to Beket-Ata on real roads. Vehicle, party, water and weather are example inputs, not
 * observations; night windows are left out, so sunset is computed from the node coordinates.
 */
export function regionExampleTrip(region: Region, nowMs: number): TripInput | null {
  const node = (id: string) => {
    const value = region.places.find(place => place.id === id)?.graph?.node_id;
    return value && region.graph.nodes.has(value) ? value : null;
  };
  const from = node("np-aktau");
  const to = node("beket-ata");
  if (!from || !to) return null;
  const tomorrow = atUtcPlus5(nowMs + 24 * 3_600_000).slice(0, 10);
  return {
    trip_id: "APP-MANGYSTAU-EXAMPLE",
    days: [{ day: 1, nodes: [from, to], start_at: `${tomorrow}T08:00:00+05:00`, stops: [] }],
    vehicle: { drive: "4WD", full_range_km: 500, fuel_fraction: 1 },
    vehicles: 1,
    people: 2,
    water_l: 20,
    weather: { temp_c: 10, gust_m_s: 6, rain_72h_mm: 0 },
  };
}
