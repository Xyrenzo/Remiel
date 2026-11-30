import json
import re
from collections import defaultdict

from shapely import normalize, union_all
from shapely.geometry import shape
from shapely.strtree import STRtree

from geo_common import (
    OSM_SOURCE, evidence, feature, geographic, layer_metadata, metric, osm_object,
    polygonal,
)

POI_KINDS = ("fuel", "settlements", "water", "medical", "sacred")
SETTLEMENT_RADII = {"city": 10_000, "town": 10_000, "village": 5_000}
SETTLEMENTS = SETTLEMENT_RADII.keys() | {"hamlet", "isolated_dwelling"}
SALT_NAME = re.compile(r"солончак|(?:^|[\s-])(?:сор|sor|salt[ -]flat)(?:$|[\s-])", re.IGNORECASE)
INLAND_SALT_WATER = {"lake", "pond", "lagoon"}
ROUTING_SETTLEMENT_SOURCE = "OpenStreetMap settlement buffer model (R1)"
OPEN_TERRAIN_SOURCE = "OpenStreetMap settlement and landuse proxy (R1)"
ZONE_TYPES = {"protected_area", "national_park", "nature_reserve"}
NONPUBLIC = {"no", "private", "permit", "military"}


def poi_kinds(tags):
    amenity = tags.get("amenity")
    natural = tags.get("natural")
    if amenity == "fuel":
        yield "fuel"
    if tags.get("place") in SETTLEMENTS:
        yield "settlements"
    if amenity == "drinking_water" or natural == "spring" or tags.get("man_made") == "water_well":
        yield "water"
    if amenity in {"hospital", "clinic", "doctors"} or tags.get("healthcare") in {"hospital", "clinic", "doctor"}:
        yield "medical"
    if (amenity == "place_of_worship"
            or tags.get("historic") in {"wayside_shrine", "wayside_cross", "monastery"}
            or (tags.get("religion") and tags.get("historic") in {"tomb", "memorial", "archaeological_site"})):
        yield "sacred"


def osm_key(kind, ref):
    return f"{kind[0]}{ref}"


def sor_method(ref, tags):
    natural = tags.get("natural")
    wetland = tags.get("wetland")
    if ref == "r3987743" or tags.get("water") in {"sea", "ocean"} or natural == "coastline":
        return None
    if natural == "salt_flat":
        return "OSM natural=salt_flat"
    if wetland in {"saltmarsh", "saltern", "tidalflat"}:
        return f"OSM wetland={wetland} candidate"
    if natural == "water" and tags.get("salt") == "yes" and tags.get("water") in INLAND_SALT_WATER:
        return "OSM inland salt water candidate"
    names = [v for k, v in tags.items() if k == "name" or k.startswith("name:")]
    if natural in {"water", "wetland", "mud"} and any(SALT_NAME.search(name) for name in names):
        return "OSM name suggests a sor/salt flat"
    return None


def zone_kind(tags):
    if tags.get("landuse") == "military":
        return "military"
    if tags.get("boundary") in ZONE_TYPES or tags.get("leisure") == "nature_reserve":
        return "protected_area"
    if tags.get("access") in NONPUBLIC and tags.get("boundary") == "restricted":
        return "access_restricted"
    return None


def permit_evidence(ref, tags, rules):
    if ref in rules:
        rule = rules[ref]
        return evidence(rule["value"], rule["source"], rule["method"], "medium")
    if tags.get("access") == "permit":
        return evidence(True, OSM_SOURCE, "OSM zone access=permit", "medium", "observed")
    return evidence(None, OSM_SOURCE, "zone classification alone does not determine permit status")


def area_layers(ref, tags):
    return sor_method(ref, tags), zone_kind(tags), tags.get("landuse") == "residential"


class LayerCollector:
    def __init__(self, region, rules_path):
        self.region = region
        self.poi = defaultdict(dict)
        self.cliffs = []
        self.sor = []
        self.zones = []
        self.residential = []
        self.rules = json.loads(rules_path.read_text(encoding="utf-8"))

    def add_poi(self, kind, ref, tags, point, method, status):
        if not self.region.covers(point):
            return
        key = osm_key(kind, ref)
        for category in poi_kinds(tags):
            self.poi[category][key] = (point, {
                **osm_object(kind, ref),
                **layer_metadata(OSM_SOURCE, method, "high" if status == "observed" else "medium", status),
                "kind": category, "name": tags.get("name"),
                "tags": tags,
            })

    def add_polygon(self, kind, ref, tags, geometry):
        key = osm_key(kind, ref)
        sor, zone, residential = area_layers(key, tags)
        poi = tuple(poi_kinds(tags))
        if not (sor or zone or residential or poi):
            return
        if not geometry.intersects(self.region):
            return
        geometry = normalize(polygonal(geometry.intersection(self.region)))
        if geometry.is_empty:
            return
        base = {**osm_object(kind, ref), "name": tags.get("name")}
        if sor:
            self.sor.append((key, geometry, {
                **base, **layer_metadata(OSM_SOURCE, sor, "low", "inferred"),
            }))
        if zone:
            self.zones.append((key, geometry, {
                **base, **layer_metadata(OSM_SOURCE, "OSM zone classification and mapped boundary", "medium", "observed"),
                "kind": zone, "permit_required": permit_evidence(key, tags, self.rules),
            }))
        if residential:
            self.residential.append(geometry)
        if poi:
            self.add_poi(kind, ref, tags, geometry.representative_point(), "interior point of OSM polygon", "inferred")

    def settlements_and_terrain(self):
        coverage = []
        terrain = [metric(area) for area in self.residential]
        region_metric = metric(self.region)
        for key, (point, props) in sorted(self.poi["settlements"].items()):
            radius = SETTLEMENT_RADII.get(props["tags"].get("place"))
            if radius is None:
                continue
            center = metric(point)
            area = polygonal(center.buffer(radius, quad_segs=16).intersection(region_metric))
            coverage.append((key, area, {
                **layer_metadata(ROUTING_SETTLEMENT_SOURCE, "metric buffer around city/town/village", "low", "inferred"),
                "radius_m": radius, "model": "settlement_buffer", "settlement_id": key,
            }))
            terrain.append(center.buffer(2_000, quad_segs=16))
        return coverage, terrain

    def poi_features(self, kind):
        for key, (point, properties) in sorted(self.poi[kind].items()):
            yield feature(key, point, properties)


class LayerIndex:
    def __init__(self, collector, coverage, terrain):
        self.sor = sorted(collector.sor, key=lambda row: row[0])
        self.zones = sorted(collector.zones, key=lambda row: row[0])
        self.sor_index = STRtree([row[1] for row in self.sor])
        self.zone_index = STRtree([row[1] for row in self.zones])
        self.cliff_index = STRtree([metric(row[1]) for row in collector.cliffs])
        self.coverage = coverage
        self.built_up = union_all(terrain)

    @staticmethod
    def overlaps(line, index):
        for i in sorted(index.query(line, predicate="intersects")):
            if line.intersection(index.geometries[i]).length > 0:
                yield i

    def __call__(self, line):
        metric_line = metric(line)
        sor_ids = [self.sor[i][0] for i in self.overlaps(line, self.sor_index)]
        zones = [self.zones[i] for i in self.overlaps(line, self.zone_index)]
        zone_ids = [row[0] for row in zones]
        permit = next((row[2]["permit_required"] for row in zones if row[2]["permit_required"]["value"] is True), None)
        restricted = any(row[2]["kind"] in {"military", "access_restricted"} for row in zones) or permit is not None
        no_coverage, coverage, no_coverage_evidence = self.coverage.classify(metric_line)
        nearest = self.cliff_index.nearest(metric_line)
        cliff = None if nearest is None else round(metric_line.distance(self.cliff_index.geometries[nearest]), 2)
        open_terrain = None if self.built_up.is_empty else not metric_line.intersects(self.built_up)

        return {
            "no_coverage": no_coverage, "sor": bool(sor_ids), "sor_ids": sor_ids,
            "restricted": restricted, "restricted_zone_ids": zone_ids,
            "permit_required": None if permit is None else True,
            "cliff_distance_m": cliff, "open_terrain": open_terrain is True,
        }, {
            "coverage": coverage,
            "no_coverage": no_coverage_evidence,
            "sor": evidence(True if sor_ids else None, OSM_SOURCE, "positive-length overlap with OSM sor candidate", "low"),
            "cliff_distance_m": evidence(cliff, OSM_SOURCE, "minimum regional AEQD distance to a mapped cliff/earth-bank line", "medium"),
            "restricted": evidence(True if restricted else None, OSM_SOURCE, "positive-length overlap with mapped military/access/permit zone", "medium"),
            "permit_required": permit or evidence(None, OSM_SOURCE, "no applicable permit rule in intersected polygons"),
            "open_terrain": evidence(open_terrain, OPEN_TERRAIN_SOURCE, "outside settlement 2 km buffer and residential landuse", "low"),
        }


def area_features(rows, projected=False):
    for key, area, properties in sorted(rows, key=lambda row: row[0]):
        yield feature(key, normalize(geographic(area)) if projected else area, properties)
