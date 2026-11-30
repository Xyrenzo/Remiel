import hashlib
import json
from pathlib import Path

import osmium
from pyproj import Geod, Transformer
from shapely import from_wkb, make_valid, normalize
from shapely.geometry import MultiPolygon, mapping
from shapely.ops import transform

OSM_SOURCE = "OpenStreetMap"
OSM_ATTRIBUTION = "© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)"
OSM_LICENSE = "https://opendatacommons.org/licenses/odbl/1-0/"
PBF_NAME = "kazakhstan-261127.osm.pbf"
PBF_URL = f"https://download.geofabrik.de/asia/kazakhstan/{PBF_NAME}"
PBF_SHA256 = "c44d962812f684e0d23af6fe64ce9e7b448741aa42bb9f91e12b68c57eb50d2f"
SNAPSHOT_AT = "2026-11-27T21:21:21Z"
REGION_RELATION = 215686
REGION_ISO = "KZ-47"
GEOD = Geod(ellps="WGS84")
METRIC_CRS = "+proj=aeqd +lat_0=44 +lon_0=53 +datum=WGS84 +units=m"
TO_METRIC = Transformer.from_crs("EPSG:4326", METRIC_CRS, always_xy=True)
TO_WGS84 = Transformer.from_crs(METRIC_CRS, "EPSG:4326", always_xy=True)


def parts(geometry, kind):
    if geometry.is_empty:
        return
    if geometry.geom_type == kind:
        yield geometry
    elif hasattr(geometry, "geoms"):
        for child in geometry.geoms:
            yield from parts(child, kind)


def polygonal(geometry):
    polygons = list(parts(make_valid(geometry), "Polygon"))
    if len(polygons) == 1:
        return polygons[0]
    return MultiPolygon(polygons)


def metric(geometry):
    return transform(TO_METRIC.transform, geometry)


def geographic(geometry):
    return transform(TO_WGS84.transform, geometry)


def read_boundary(pbf):
    factory = osmium.geom.WKBFactory()
    region_filter = osmium.filter.TagFilter(("ISO3166-2", REGION_ISO))
    areas = osmium.FileProcessor(str(pbf)).with_areas(region_filter)
    areas = areas.with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
    for area in areas:
        if area.from_way() or area.orig_id() != REGION_RELATION:
            continue
        boundary = polygonal(from_wkb(bytes.fromhex(factory.create_multipolygon(area))))
        if boundary.is_empty:
            break
        return boundary
    raise ValueError(f"Missing administrative boundary {REGION_RELATION} ({REGION_ISO})")


def evidence(value, source, method, confidence=None, status="inferred"):
    return {
        "value": value, "source": source, "method": method,
        "confidence": confidence if value is not None else None,
        "status": status if value is not None else "unknown",
    }


def layer_metadata(source, method, confidence, status):
    return {"source": source, "method": method, "confidence": confidence, "status": status}


def osm_object(kind, ref):
    return {
        "osm_type": kind, "osm_id": ref,
        "osm_url": f"https://www.openstreetmap.org/{kind}/{ref}",
        "snapshot_at": SNAPSHOT_AT,
    }


def feature(ref, geometry, properties):
    return {"type": "Feature", "id": ref, "geometry": mapping(geometry), "properties": properties}


def boundary_feature(boundary):
    return feature(f"r{REGION_RELATION}", normalize(boundary), {
        **osm_object("relation", REGION_RELATION), "iso3166_2": REGION_ISO,
        "attribution": OSM_ATTRIBUTION, "license": OSM_LICENSE,
    })


def json_text(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))


def write_json(path, value):
    with path.open("w", encoding="utf-8", newline="\n") as out:
        out.write(json_text(value) + "\n")


def write_collection(path, features, attribution=OSM_ATTRIBUTION, license_url=OSM_LICENSE, trailer=None):
    # Stream features so the full road GeoJSON need not be stored in memory.
    with path.open("w", encoding="utf-8", newline="\n") as out:
        out.write('{"type":"FeatureCollection","attribution":' + json_text(attribution))
        out.write(',"license":' + json_text(license_url) + ',"features":[\n')
        for i, entry in enumerate(features):
            if i:
                out.write(",\n")
            out.write(json_text(entry))
        out.write("\n]")
        # Members known only after streaming all features (e.g. the provenance dictionary).
        for key, value in (trailer() if trailer else {}).items():
            out.write(",\n" + json_text(key) + ":" + json_text(value))
        out.write("}\n")


def file_info(path):
    with Path(path).open("rb") as binary:
        sha256 = hashlib.file_digest(binary, "sha256").hexdigest()
    return {"bytes": path.stat().st_size, "sha256": sha256}
