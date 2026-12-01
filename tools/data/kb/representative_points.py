"""Representative points for KB records that are not one physical place (ТЗ §5: places.jsonl carries coordinates).

Organisations and zones have no single location. Their point is derived from other records and says so in
`geo` (method, confidence "low", a note on what the point is and is not). They are never linked to the road
graph (`graph.node_id` stays null): no route, nearest-place search or place picker uses them, so routing and
the assistant behave exactly as before.
"""
from __future__ import annotations

import json
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
AKTAU = "np-aktau"


def _osm_source(sid, url, title, accessed_at):
    return {"id": sid, "kind": "osm", "url": url, "title": title, "publisher": "OpenStreetMap contributors",
            "license": "ODbL 1.0", "accessed_at": accessed_at}


def _set(record, coordinates, geo, source=None):
    if record["coordinates"] is not None:
        raise SystemExit(f"{record['id']}: already has coordinates")
    if source and source["id"] not in {s["id"] for s in record["sources"]}:
        record["sources"].append(source)
    record["coordinates"] = [round(coordinates[0], 7), round(coordinates[1], 7)]
    record["geo"] = geo
    record["graph"] = {**record["graph"], "node_id": None, "snap_distance_m": None}


def apply(places):
    by_id = {p["id"]: p for p in places}
    aktau = by_id[AKTAU]
    aktau_osm = next(s for s in aktau["sources"] if s["id"] == "osm")
    city = _osm_source("osm-aktau", aktau_osm["url"], "OpenStreetMap node of Aktau (city)", aktau_osm["accessed_at"])
    offices = {
        "dchs-mangystau": "The official address (contacts field: Aktau, 24th microdistrict, building 6) is in Aktau; "
                          "the point is the OSM node of Aktau, not the building.",
        "tourism-department-mangystau": "The official address (contacts field: postal code 130000, 14th microdistrict, "
                                        "building 1) is in Aktau; the point is the OSM node of Aktau, not the building.",
        "kz-emergency-numbers": "Nationwide numbers; the point is Aktau, where the Mangystau DChS crisis centre listed "
                                "here is (see dchs-mangystau). It does not mean the service is limited to the city.",
    }
    for pid, note in offices.items():
        _set(by_id[pid], aktau["coordinates"],
             {"source_id": "osm-aktau", "method": "settlement_of_official_address", "confidence": "low", "note": note},
             city)

    # The UNESCO series and the reserve that manages it: the mean of the component sites' own coordinates.
    components = sorted((p for p in places if p["type"] == "sacred_site" and (p["flags"].get("unesco") or {}).get("status")
                         == "world_heritage" and p["coordinates"]), key=lambda p: p["id"])
    if not components:
        raise SystemExit("no UNESCO component with coordinates")
    centroid = [sum(p["coordinates"][0] for p in components) / len(components),
                sum(p["coordinates"][1] for p in components) / len(components)]
    names = ", ".join(p["id"] for p in components)
    for pid in ("rock-mosques-unesco-series", "mangystau-history-reserve"):
        record = by_id[pid]
        source_id = "unesco-decision" if any(s["id"] == "unesco-decision" for s in record["sources"]) else record["sources"][0]["id"]
        _set(record, centroid, {"source_id": source_id, "method": "centroid_of_unesco_components", "confidence": "low",
                                "note": f"Mean of the coordinates of the {len(components)} component sites ({names}); "
                                        "not a building or an entrance."})

    # Region-wide advice: the centre of the region's boundary box (data/geo/region.geojson, OSM relation 215686).
    region = json.load(open(os.path.join(ROOT, "data/geo/region.geojson"), encoding="utf-8"))
    xs, ys = [], []

    def walk(c):
        if isinstance(c[0], (int, float)):
            xs.append(c[0]); ys.append(c[1])
        else:
            for item in c:
                walk(item)
    walk(region["geometry"]["coordinates"])
    props = region["properties"]
    boundary = _osm_source("osm-region", props["osm_url"], "OpenStreetMap boundary of Mangystau Region (relation 215686)",
                           str(props.get("snapshot_at", aktau_osm["accessed_at"]))[:10])
    _set(by_id["mangystau-steppe-safety"], [(min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2],
         {"source_id": "osm-region", "method": "region_bbox_centre", "confidence": "low",
          "note": "Advice for the whole region; the point only places the record and is not a location."}, boundary)
