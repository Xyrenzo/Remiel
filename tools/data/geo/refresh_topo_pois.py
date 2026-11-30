"""Refresh the topo style's embedded points from pinned OpenStreetMap inputs."""

import json

from terrain_sources import ROOT, region_bounds


STYLE = ROOT / "apps/mobile/public/map/style-topo.json"
FEATURES_START = '      "data": {"type": "FeatureCollection", "features": [\n'
FEATURES_END = "\n      ]}"


def feature(ref, name, kind, coordinates):
    return {
        "type": "Feature",
        "id": ref,
        "geometry": {"type": "Point", "coordinates": coordinates},
        "properties": {"name": name, "kind": kind},
    }


def point_features():
    for category in ("sacred", "fuel", "water"):
        data = json.loads((ROOT / f"data/geo/poi_{category}.geojson").read_text(encoding="utf-8"))
        for item in data["features"]:
            properties = item["properties"]
            tags = properties["tags"]
            kind = category
            if category == "water":
                kind = tags.get("amenity") or tags.get("man_made") or tags["natural"]
            yield feature(
                f'{properties["osm_type"]}/{properties["osm_id"]}',
                properties["name"], kind, item["geometry"]["coordinates"],
            )

    raw = json.loads((ROOT / "data/kb/raw/osm_pois.json").read_text(encoding="utf-8"))
    west, south, east, north = region_bounds()
    for item in raw["items"]:
        tags = item["tags"]
        lon, lat = item["lon"], item["lat"]
        if tags.get("tourism") == "viewpoint" and west <= lon <= east and south <= lat <= north:
            yield feature(item["ref"], tags.get("name"), "viewpoint", [lon, lat])


def main():
    # The rest of the style is hand-edited. Replace only the inline feature array.
    original = STYLE.read_text(encoding="utf-8")
    before, remainder = original.split(FEATURES_START, 1)
    _, after = ("\n" + remainder).split(FEATURES_END, 1)
    points = {point["id"]: point for point in point_features()}
    lines = ",\n".join(
        "        " + json.dumps(point, ensure_ascii=False, separators=(",", ":"))
        for point in sorted(points.values(), key=lambda point: point["id"])
    )
    updated = before + FEATURES_START + lines + FEATURES_END + after
    if json.loads(updated)["sources"]["orientation"]["data"]["features"] != [
        points[key] for key in sorted(points)
    ]:
        raise ValueError("Style feature array is invalid")
    STYLE.write_text(updated, encoding="utf-8", newline="\n")
    print(f"Embedded {len(points)} OSM points in the topo style")


if __name__ == "__main__":
    main()
