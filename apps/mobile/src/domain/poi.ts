/// <reference types="vite/client" />
// One marker scheme for the map, its legend and place lists. Glyphs: Mapbox Maki (CC0-1.0) and
// Temaki (CC0-1.0, cliff). Colours are chosen for contrast on both the topo and satellite basemaps.
import campsite from "@mapbox/maki/icons/campsite.svg?raw";
import drinkingWater from "@mapbox/maki/icons/drinking-water.svg?raw";
import fire from "@mapbox/maki/icons/fire-station.svg?raw";
import fuel from "@mapbox/maki/icons/fuel.svg?raw";
import hospital from "@mapbox/maki/icons/hospital.svg?raw";
import lodging from "@mapbox/maki/icons/lodging.svg?raw";
import marker from "@mapbox/maki/icons/marker.svg?raw";
import monument from "@mapbox/maki/icons/monument.svg?raw";
import natural from "@mapbox/maki/icons/natural.svg?raw";
import police from "@mapbox/maki/icons/police.svg?raw";
import muslim from "@mapbox/maki/icons/religious-muslim.svg?raw";
import roadblock from "@mapbox/maki/icons/roadblock.svg?raw";
import viewpoint from "@mapbox/maki/icons/viewpoint.svg?raw";
import village from "@mapbox/maki/icons/village.svg?raw";
import wetland from "@mapbox/maki/icons/wetland.svg?raw";
import cliff from "@rapideditor/temaki/icons/cliff_falling_rocks.svg?raw";
import type { TextKey } from "../i18n/index.ts";

export type PoiCategory = "fuel" | "water" | "medical" | "settlement" | "sacred" | "viewpoint" | "camp" | "lodging"
  | "landmark" | "monument" | "police" | "emergency" | "cliff" | "permit" | "salt_flat" | "other";

export interface PoiStyle {
  svg: string;
  color: string;
  label: TextKey;
}

export const poiStyles: Record<PoiCategory, PoiStyle> = {
  fuel: { svg: fuel, color: "#c2410c", label: "poi_fuel" },
  water: { svg: drinkingWater, color: "#0277bd", label: "poi_water" },
  medical: { svg: hospital, color: "#c62828", label: "poi_medical" },
  settlement: { svg: village, color: "#455a64", label: "poi_settlement" },
  sacred: { svg: muslim, color: "#6a1b9a", label: "poi_sacred" },
  viewpoint: { svg: viewpoint, color: "#2e7d32", label: "poi_viewpoint" },
  camp: { svg: campsite, color: "#795548", label: "poi_camp" },
  lodging: { svg: lodging, color: "#5d4037", label: "poi_lodging" },
  landmark: { svg: natural, color: "#00796b", label: "poi_landmark" },
  monument: { svg: monument, color: "#6d4c41", label: "poi_monument" },
  police: { svg: police, color: "#1a237e", label: "poi_police" },
  emergency: { svg: fire, color: "#b71c1c", label: "poi_emergency" },
  cliff: { svg: cliff, color: "#ad1457", label: "poi_cliff" },
  permit: { svg: roadblock, color: "#e65100", label: "poi_permit" },
  salt_flat: { svg: wetland, color: "#78909c", label: "poi_salt_flat" },
  other: { svg: marker, color: "#546e7a", label: "poi_other" },
};

/** Knowledge-base record type → marker category. */
export function kbCategory(type: string, osmTourism?: string): PoiCategory {
  switch (type) {
    case "fuel_station": return "fuel";
    case "water_source": return "water";
    case "medical_facility": return "medical";
    case "settlement": return "settlement";
    case "sacred_site": return "sacred";
    case "viewpoint": return "viewpoint";
    case "accommodation": return osmTourism === "camp_site" ? "camp" : "lodging";
    case "natural_landmark": case "protected_area": return "landmark";
    case "attraction": case "museum": case "heritage_site": return "monument";
    case "police": return "police";
    case "emergency_service": return "emergency";
    default: return "other";
  }
}

/** White glyph markup for a badge (Maki SVGs carry no fill). */
export function glyph(category: PoiCategory): string {
  return poiStyles[category].svg.replace(/<\?xml[^>]*>/, "").replace("<svg", '<svg fill="#ffffff" aria-hidden="true"');
}
