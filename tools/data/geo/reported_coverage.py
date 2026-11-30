"""Turn place-specific deployment reports into small, explicitly inferred footprints."""
import json
from datetime import date
from pathlib import Path

from shapely.geometry import LineString, Point, Polygon

from geo_common import layer_metadata, metric, osm_object, polygonal


SOURCE = Path("data/geo/sources/reported_coverage.json")
DATASET = Path(__file__).resolve().parents[3] / SOURCE
MAX_BYTES = 300_000
PLACE_RADIUS_M = 500


def load_reports(path):
    if path.stat().st_size > MAX_BYTES:
        raise ValueError(f"{path.name} exceeds {MAX_BYTES} bytes")
    doc = json.loads(path.read_text(encoding="utf-8"))
    if doc["schema_version"] != 1:
        raise ValueError("Unsupported coverage report version")
    reports = {}
    for report in doc["reports"]:
        ref = report["id"]
        if ref in reports or report["status"] != "reported" or report["confidence"] != "medium":
            raise ValueError(f"Invalid or duplicate deployment report: {ref}")
        if not report["url"].startswith("https://") or not all(
            report[field].strip() for field in ("id", "publisher", "place", "operator", "technology", "quote")
        ):
            raise ValueError(f"Missing deployment report details: {ref}")
        date.fromisoformat(report["date"])
        anchor = report["osm"]
        if anchor is None:
            if not report["location_note"].strip():
                raise ValueError(f"Missing reason for unresolved place: {ref}")
        elif anchor["type"] not in ("node", "way") or anchor["id"] <= 0 or not anchor["name"].strip():
            raise ValueError(f"Invalid OSM anchor: {ref}")
        reports[ref] = report
    return reports


class ReportedPlaces:
    """Resolve curated OSM IDs during the main extract scan and verify their pinned names."""

    def __init__(self, reports):
        self.reports = reports
        self.names = {}
        self.points = {}
        for report in reports.values():
            if (anchor := report["osm"]) is not None:
                key = (anchor["type"], anchor["id"])
                self.names.setdefault(key, set()).add(anchor["name"])

    def add(self, key, tags, points):
        names = {value for tag, value in tags.items() if tag == "name" or tag.startswith("name:")}
        if not self.names[key].issubset(names):
            raise ValueError(f"Reported place name does not match OSM {key}")
        if key[0] == "node":
            center = Point(points[0])
        elif len(points) >= 4 and points[0] == points[-1]:
            center = polygonal(Polygon(points)).representative_point()
        else:
            center = LineString(points).interpolate(0.5, normalized=True)
        if not center.is_empty:
            self.points[key] = center

    def footprints(self, region):
        region_m = metric(region)
        rows = []
        for ref, report in sorted(self.reports.items()):
            if (anchor := report["osm"]) is None:
                continue
            key = (anchor["type"], anchor["id"])
            point = self.points.get(key)
            if point is None or not region.covers(point):
                raise ValueError(f"Reported place {ref} does not resolve inside the pinned OSM region")
            area = polygonal(metric(point).buffer(PLACE_RADIUS_M, quad_segs=16).intersection(region_m))
            rows.append((ref, area, {
                **osm_object(*key),
                **layer_metadata(report["url"], "500 m model vicinity of a named OSM place", "low", "inferred"),
                "model": "reported_place_vicinity",
                "center": [point.x, point.y],
                "radius_m": PLACE_RADIUS_M,
                "report": {field: report[field] for field in (
                    "id", "date", "publisher", "place", "operator", "technology", "status", "confidence"
                )},
            }))
        return rows
