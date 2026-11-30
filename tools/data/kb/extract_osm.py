"""Extracts KB candidate POIs of the Mangystau region from the pinned OSM PBF.

usage: python tools/data/kb/extract_osm.py <kazakhstan-261127.osm.pbf> data/kb/raw/osm_pois.json

Deterministic: output sorted by (type, id), coordinates rounded to 7 digits.
Region: inside the polygon of OSM relation 215686 (Mangystau Region, KZ-47).
"""
import hashlib
import json
import sys

import osmium
from shapely import wkb as swkb
from shapely.geometry import Point
from shapely.prepared import prep

PBF_SHA256 = "c44d962812f684e0d23af6fe64ce9e7b448741aa42bb9f91e12b68c57eb50d2f"
REGION_REL = 215686

# tags copied into the extract (name* tags are always kept)
KEEP = {
    "place", "amenity", "healthcare", "historic", "tourism", "natural", "religion", "denomination",
    "boundary", "leisure", "protect_class", "man_made", "office", "military", "emergency",
    "brand", "operator", "opening_hours", "phone", "contact:phone", "website", "contact:website",
    "wikidata", "wikipedia", "heritage", "ref", "population", "drinking_water", "highway",
    "fuel:diesel", "fuel:octane_80", "fuel:octane_92", "fuel:octane_95", "fuel:octane_98",
    "fuel:lpg", "fuel:cng", "addr:city", "addr:village", "addr:place", "addr:street",
    "addr:housenumber", "emergency_ward", "access", "fee", "description",
}


def wanted(t) -> str | None:
    """Returns the extract category of a tag set, or None."""
    g = t.get
    if g("place") in ("city", "town", "village", "hamlet"):
        return "settlement"
    if g("amenity") == "fuel":
        return "fuel"
    if g("amenity") in ("hospital", "clinic", "doctors") or g("healthcare") in ("hospital", "clinic", "doctor", "centre"):
        return "medical"
    if g("amenity") == "drinking_water" or g("natural") == "spring" or g("man_made") in ("water_well", "water_tap"):
        return "water"
    if g("amenity") == "fire_station" or g("emergency") == "ambulance_station":
        return "emergency"
    if g("amenity") == "police":
        return "police"
    if g("amenity") == "place_of_worship":
        return "worship"
    if g("tourism") == "museum":
        return "museum"
    if g("boundary") in ("protected_area", "national_park") or g("leisure") == "nature_reserve":
        return "protected"
    if not (g("name") or g("name:ru") or g("name:kk") or g("name:en")):
        return None
    if g("historic"):
        return "historic"
    if g("tourism") in ("attraction", "viewpoint"):
        return "tourism"
    if g("tourism") in ("hotel", "guest_house", "hostel", "motel", "camp_site"):
        return "accommodation"
    if g("tourism") == "information":
        return "information"
    if g("natural") in ("peak", "cave_entrance", "arch", "rock", "stone", "cliff", "plateau", "valley",
                        "fell", "bay", "cape", "beach", "scree", "water", "wetland", "ridge", "gorge",
                        "saddle", "sinkhole"):
        return "natural"
    if g("place") in ("neighbourhood", "locality", "peninsula", "island") and g("wikidata"):
        return "natural"
    return None


def main(pbf: str, out: str) -> None:
    digest = hashlib.sha256()
    with open(pbf, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    if digest.hexdigest() != PBF_SHA256:
        raise SystemExit(f"unexpected PBF sha256 {digest.hexdigest()} (pinned {PBF_SHA256})")

    fab = osmium.geom.WKBFactory()
    poly = None
    areas = osmium.FileProcessor(pbf).with_areas(osmium.filter.TagFilter(("admin_level", "4"))) \
        .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
    for o in areas:
        if not o.from_way() and o.orig_id() == REGION_REL:
            poly = swkb.loads(fab.create_multipolygon(o), hex=True)
            break
    if poly is None:
        raise SystemExit("region boundary not found")
    prepared = prep(poly)
    minx, miny, maxx, maxy = poly.bounds

    def inside(lon: float, lat: float) -> bool:
        return minx <= lon <= maxx and miny <= lat <= maxy and prepared.contains(Point(lon, lat))

    found: dict[str, dict] = {}

    def add(ref: str, cat: str, tags, lon: float, lat: float, method: str) -> None:
        if not inside(lon, lat):
            return
        kept = {t.k: t.v for t in tags if t.k in KEEP or t.k.startswith(("name", "alt_name", "old_name", "official_name", "loc_name"))}
        found[ref] = {"ref": ref, "cat": cat, "lon": round(lon, 7), "lat": round(lat, 7),
                      "method": method, "tags": dict(sorted(kept.items()))}

    # nodes and ways
    for o in osmium.FileProcessor(pbf).with_locations():
        if len(o.tags) == 0:
            continue
        if o.is_node():
            cat = wanted(o.tags)
            if cat and o.location.valid():
                add(f"node/{o.id}", cat, o.tags, o.location.lon, o.location.lat, "osm_node")
        elif o.is_way():
            cat = wanted(o.tags)
            if not cat:
                continue
            pts = [(n.location.lon, n.location.lat) for n in o.nodes if n.location.valid()]
            if not pts:
                continue
            if len(pts) > 1 and pts[0] == pts[-1]:
                pts = pts[:-1]
            lon = sum(p[0] for p in pts) / len(pts)
            lat = sum(p[1] for p in pts) / len(pts)
            add(f"way/{o.id}", cat, o.tags, lon, lat, "osm_way_vertex_mean")

    # multipolygon / boundary relations
    for o in osmium.FileProcessor(pbf).with_areas().with_filter(osmium.filter.EntityFilter(osmium.osm.AREA)):
        if o.from_way() or o.orig_id() == REGION_REL or len(o.tags) == 0:
            continue
        cat = wanted(o.tags)
        if not cat:
            continue
        try:
            geom = swkb.loads(fab.create_multipolygon(o), hex=True)
        except RuntimeError:
            continue
        pt = geom.representative_point()
        add(f"relation/{o.orig_id()}", cat, o.tags, pt.x, pt.y, "osm_relation_representative_point")

    items = sorted(found.values(), key=lambda r: (r["ref"].split("/")[0], int(r["ref"].split("/")[1])))
    doc = {
        "source": {
            "file": "kazakhstan-261127.osm.pbf",
            "url": "https://download.geofabrik.de/asia/kazakhstan/kazakhstan-261127.osm.pbf",
            "sha256": PBF_SHA256,
            "osm_data_through": "2026-11-27T21:21:21Z",
            "downloaded_at": "2026-11-28",
            "license": "ODbL 1.0, (c) OpenStreetMap contributors",
            "region": f"relation/{REGION_REL}",
        },
        "items": items,
    }
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write('{"source": ' + json.dumps(doc["source"], ensure_ascii=False) + ',\n"items": [\n')
        fh.write(",\n".join(json.dumps(i, ensure_ascii=False) for i in items))
        fh.write("\n]}\n")
    counts: dict[str, int] = {}
    for i in items:
        counts[i["cat"]] = counts.get(i["cat"], 0) + 1
    print(len(items), json.dumps(dict(sorted(counts.items()))))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
