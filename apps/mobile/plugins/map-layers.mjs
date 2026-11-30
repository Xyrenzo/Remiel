// Builds the app's offline map overlays from committed data (no network):
//  map/pois.geojson  — OSM points (fuel, water, medical, settlements, sacred) + KB viewpoints and camp sites
//  map/areas.geojson — cliffs (lines), permit/protected zones and salt flats (polygons)
// Every feature keeps its source and status so the map can say where it came from.
import { readFileSync } from "node:fs";

const read = (root, path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const names = (properties) => {
  const tags = properties.tags ?? {};
  return {
    name: properties.name ?? tags.name ?? null,
    name_en: tags["name:en"] ?? tags.int_name ?? null,
    name_kk: tags["name:kk"] ?? null,
    name_ru: tags["name:ru"] ?? null,
  };
};

export function buildMapLayers(root) {
  const pois = [];
  for (const [file, cat] of [["poi_fuel", "fuel"], ["poi_water", "water"], ["poi_medical", "medical"],
    ["poi_settlements", "settlement"], ["poi_sacred", "sacred"]]) {
    for (const feature of read(root, `data/geo/${file}.geojson`).features) {
      if (feature.geometry?.type !== "Point") continue;
      const p = feature.properties ?? {};
      pois.push({ type: "Feature", geometry: feature.geometry, properties: {
        cat, ...names(p), src: p.osm_url ?? p.source ?? null, status: p.status ?? null,
        rank: cat === "settlement" ? (["city", "town"].includes(p.tags?.place) ? 1 : 2) : 3,
      } });
    }
  }
  const kb = readFileSync(new URL("data/kb/places.jsonl", root), "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  for (const place of kb) {
    const cat = place.type === "viewpoint" ? "viewpoint"
      : place.type === "accommodation" && place.osm?.tags?.tourism === "camp_site" ? "camp" : null;
    if (!cat || !Array.isArray(place.coordinates)) continue;
    pois.push({ type: "Feature", geometry: { type: "Point", coordinates: place.coordinates.slice(0, 2) }, properties: {
      cat, name: place.names?.ru ?? null, name_en: place.names?.en ?? null, name_kk: place.names?.kk ?? null,
      name_ru: place.names?.ru ?? null, src: `kb:place:${place.id}`, status: place.geo?.confidence ?? null, rank: 2,
    } });
  }
  const areas = [];
  for (const feature of read(root, "data/geo/cliffs.geojson").features) {
    areas.push({ type: "Feature", geometry: feature.geometry, properties: { cat: "cliff", src: feature.properties?.osm_url ?? null, status: feature.properties?.status ?? null } });
  }
  for (const feature of read(root, "data/geo/restricted.geojson").features) {
    const p = feature.properties ?? {};
    areas.push({ type: "Feature", geometry: feature.geometry, properties: {
      cat: "permit", name: p.name ?? null, src: p.osm_url ?? null, status: p.status ?? null,
      permit: p.permit_required ? JSON.stringify(p.permit_required).slice(0, 300) : null,
    } });
  }
  for (const feature of read(root, "data/geo/sor.geojson").features) {
    const p = feature.properties ?? {};
    areas.push({ type: "Feature", geometry: feature.geometry, properties: { cat: "salt_flat", name: p.name ?? null, src: p.osm_url ?? null, status: p.status ?? null } });
  }
  return {
    pois: JSON.stringify({ type: "FeatureCollection", features: pois }),
    areas: JSON.stringify({ type: "FeatureCollection", features: areas }),
  };
}
