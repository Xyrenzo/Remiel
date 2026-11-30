"""Low-confidence cellular footprints from mapped infrastructure and settlement proxies."""
import re

from shapely import STRtree, prepare, union_all

from geo_common import OSM_SOURCE, evidence, layer_metadata, metric, osm_object, polygonal

RADIO_RADII_M = {"GSM": 15_000, "UMTS": 10_000, "LTE": 8_000, "NR": 5_000}
OSM_COVERAGE_SOURCE = "OpenStreetMap communication infrastructure and settlements"
STRUCTURES = {"mast", "tower", "communications_tower", "antenna"}
MOBILE_OPERATORS = {"kcell", "activ", "beeline", "кар-тел", "tele2", "tele 2", "altel", "алтел"}
NON_CELLULAR = ("radio", "television", "microwave", "bos", "radio_amateur")
RADIO_PATTERNS = {
    "GSM": r"(gsm|2g)\d*",
    "UMTS": r"(umts|3g|hspa)\d*\+?",
    "LTE": r"(lte|4g)\d*\+?",
    "NR": r"(nr|5g|5g_nr)\d*",
}
OPERATOR_TAGS = ("operator", "operator:en", "operator:ru", "operator:kk", "operator:wikidata")


def tower_evidence(tags):
    """Return a mobile or generic communication candidate and its mapped radio types."""
    structure = tags.get("man_made")
    if structure not in STRUCTURES:
        return None
    mobile = tags.get("communication:mobile_phone", "").strip().lower()
    if mobile == "no":
        return None
    tokens = set(re.split(r"[; ,]+", mobile))
    tokens.update(re.split(r"[; ,]+", tags.get("technology:mobile_phone", "").lower()))
    tokens.update(key.split(":")[-1].lower() for key, value in tags.items()
                  if key.startswith("communication:") and value.strip().lower() == "yes")
    radios = [radio for radio, pattern in RADIO_PATTERNS.items()
              if any(re.fullmatch(pattern, token) for token in tokens)]
    operators = {key: tags[key] for key in OPERATOR_TAGS if tags.get(key)}
    named_mobile = any(name.strip().casefold() in MOBILE_OPERATORS
                       for value in operators.values() for name in value.split(";"))
    if mobile == "yes" or tags.get("communication") == "mobile_phone" or radios:
        reason = "mobile_phone_tag"
    elif named_mobile and tags.get("tower:type") == "communication":
        reason = "mobile_operator_tag"
    elif (tags.get("tower:type") == "communication" or structure == "communications_tower") and not any(
            tags.get(f"communication:{kind}") not in (None, "", "no") for kind in NON_CELLULAR):
        reason = "generic_communication"
    else:
        return None
    return reason, radios, operators


def tower_footprints(towers, region, terrain=None):
    region_m = metric(region)
    rows = []
    for (kind, ref), (point, tags, (reason, radios, operators)) in sorted(towers.items()):
        center = metric(point)
        # The outline is the union of concentric radio footprints at this mapped location.
        radii = {radio: RADIO_RADII_M[radio] for radio in radios}
        default = 8_000 if reason == "generic_communication" else 10_000
        radius = max(radii.values(), default=default)
        area = center.buffer(radius, quad_segs=16)
        if not area.intersects(region_m):
            continue
        shadow = terrain.footprint(center, radius, tags.get("height")) if terrain else None
        if shadow is not None:
            area, height = shadow
        area = polygonal(area.intersection(region_m))
        if area.is_empty:
            continue
        method = "radial footprint with Copernicus GLO-30 first terrain shadow" if shadow else "metric radial footprint"
        source = f"{OSM_SOURCE} and Copernicus DEM GLO-30" if shadow else OSM_SOURCE
        properties = {
            **osm_object(kind, ref), **layer_metadata(source, method, "low", "inferred"),
            "model": "osm_tower", "tower_evidence": reason, "radius_m": radius,
            "radio_radii_m": radii, "operator_tags": operators, "terrain_shadow": shadow is not None,
            "center": [point.x, point.y],
        }
        if shadow is not None:
            properties["antenna_height_assumed_m"] = height
        rows.append((f"{kind[0]}{ref}", area, properties))
    return rows


class CoverageIndex:
    def __init__(self, osm_rows, cell_rows=(), reported_rows=()):
        self.area = union_all([area for _, area, _ in [*osm_rows, *cell_rows]])
        prepare(self.area)
        self.report_ids = [ref for ref, _, _ in reported_rows]
        self.report_index = STRtree([area for _, area, _ in reported_rows])
        self.source = OSM_COVERAGE_SOURCE
        if any(row[2].get("terrain_shadow") for row in osm_rows):
            self.source += " with Copernicus DEM GLO-30"
        if cell_rows:
            self.source += " and OpenCelliD"

    def classify(self, line):
        method = "at least half of edge length inside the union of modeled coverage"
        if self.area.is_empty and not self.report_ids:
            return (False, evidence(None, self.source, method),
                    evidence(None, self.source, "missing coverage model"))
        no_coverage = not self.area.covers(line) and (
            not self.area.intersects(line) or line.intersection(self.area).length < line.length / 2
        )
        if no_coverage and self.report_ids:
            matches = sorted(self.report_index.query(line, predicate="intersects"))
            matches = [i for i in matches if self.report_index.geometries[i].intersection(line).length > 0]
            if matches:
                extent = union_all([self.area.intersection(line), *(
                    self.report_index.geometries[i].intersection(line) for i in matches
                )])
                if extent.length >= line.length / 2:
                    source = self.source + " and deployment reports " + ", ".join(self.report_ids[i] for i in matches)
                    method = "at least half of edge inside modeled coverage with inferred named-place vicinities"
                    return (False, evidence("likely_covered", source, method, "low"),
                            evidence(False, source, method, "low"))
        return (
            no_coverage,
            evidence("outside_model" if no_coverage else "likely_covered", self.source, method, "low"),
            evidence(no_coverage, self.source, "more than half of edge outside modeled coverage", "low"),
        )
