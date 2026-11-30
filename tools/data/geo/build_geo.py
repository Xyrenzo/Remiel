import argparse
from collections import Counter
from contextlib import nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory

import osmium
from shapely import from_wkb
from shapely.geometry import LineString, Point, Polygon
from shapely.prepared import prep

from compact import ProvenanceProfiles, compact_features
from coverage_terrain import DEM_CREDIT, TerrainShadow
from geo_common import (
    OSM_ATTRIBUTION, OSM_LICENSE, OSM_SOURCE, PBF_SHA256, PBF_URL, REGION_ISO, REGION_RELATION, SNAPSHOT_AT,
    boundary_feature, feature, file_info, layer_metadata, osm_object, parts,
    polygonal, read_boundary, write_collection, write_json,
)
from import_opencellid import ATTRIBUTION as CELL_CREDIT, DOWNLOAD_URL, LAYER_NAME, LICENSE as CELL_LICENSE
from import_opencellid import cell_footprints, resolve_export
from layers import LayerCollector, LayerIndex, POI_KINDS, area_features, area_layers, osm_key, poi_kinds
from mobile_coverage import CoverageIndex, tower_evidence, tower_footprints
from reported_coverage import DATASET, SOURCE as REPORT_SOURCE, ReportedPlaces, load_reports
from roads import HIGHWAYS, NetworkStats, Road, blocks_motor_vehicles, road_access, road_direction, road_features

RULES = Path(__file__).with_name("restricted_rules.json")
AREA_TAGS = (
    "natural", "wetland", "landuse", "boundary", "leisure", "place", "amenity",
    "historic", "healthcare", "access", "man_made",
)
OBJECT_TAGS = AREA_TAGS + ("barrier", "highway", "type")


def inside_bounds(point, bounds):
    x, y = point
    return bounds[0] <= x <= bounds[2] and bounds[1] <= y <= bounds[3]


def way_points(way):
    nodes = [(n.ref, (n.lon, n.lat)) for n in way.nodes if n.location.valid()]
    return nodes if len(nodes) == len(way.nodes) else []


def hits_bounds(points, bounds):
    xs, ys = zip(*(p for _, p in points))
    return max(xs) >= bounds[0] and min(xs) <= bounds[2] and max(ys) >= bounds[1] and min(ys) <= bounds[3]


def collect(pbf, region, reported):
    prepared = prep(region)
    bounds = region.bounds
    roads, blocked, restrictions, towers = [], set(), [], {}
    # At this latitude the expanded box contains all sites within the maximum 15 km range.
    tower_bounds = (bounds[0] - 0.3, bounds[1] - 0.3, bounds[2] + 0.3, bounds[3] + 0.3)
    excluded = Counter()
    collector = LayerCollector(region, RULES)
    factory = osmium.geom.WKBFactory()
    objects = osmium.FileProcessor(str(pbf)).with_areas(osmium.filter.KeyFilter(*AREA_TAGS))
    objects = objects.with_filter(osmium.filter.KeyFilter(*OBJECT_TAGS))
    for obj in objects:
        tags = dict(obj.tags)
        tower = tower_evidence(tags) if obj.is_node() or obj.is_way() else None
        if obj.is_node():
            if ("node", obj.id) in reported.names and obj.location.valid():
                reported.add(("node", obj.id), tags, [(obj.lon, obj.lat)])
            if tower and obj.location.valid() and inside_bounds((obj.lon, obj.lat), tower_bounds):
                towers[("node", obj.id)] = (Point(obj.lon, obj.lat), tags, tower)
            if obj.location.valid() and inside_bounds((obj.lon, obj.lat), bounds):
                if "barrier" in tags and blocks_motor_vehicles(tags):
                    blocked.add(str(obj.id))
                if any(poi_kinds(tags)):
                    collector.add_poi("node", obj.id, tags, Point(obj.lon, obj.lat), "OSM point", "observed")
        elif obj.is_way():
            take_road = tags.get("highway") in HIGHWAYS
            cliff = tags.get("natural") in {"cliff", "earth_bank"} or tags.get("man_made") == "embankment" and tags.get("embankment") == "earth_bank"
            poi = tuple(poi_kinds(tags))
            is_reported = ("way", obj.id) in reported.names
            if not (take_road or cliff or poi or tower or is_reported):
                continue
            points = way_points(obj)
            if len(points) < 2 or not hits_bounds(points, tower_bounds if tower else bounds):
                continue
            coordinates = [p for _, p in points]
            if is_reported:
                reported.add(("way", obj.id), tags, coordinates)
            line = LineString(coordinates)
            if tower:
                center = line.interpolate(0.5, normalized=True)
                if points[0][0] == points[-1][0] and len(points) >= 4:
                    area = polygonal(Polygon(coordinates))
                    if not area.is_empty:
                        center = area.representative_point()
                towers[("way", obj.id)] = (center, tags, tower)
            if not (take_road or cliff or poi):
                continue
            if not prepared.intersects(line):
                # A closed POI polygon can enclose part of the region even if its ring misses it.
                if poi and points[0][0] == points[-1][0] and len(points) >= 4:
                    collector.add_polygon("way", obj.id, tags, polygonal(Polygon(coordinates)))
                continue
            if take_road:
                exclusion, access = road_access(tags)
                direction = road_direction(tags)
                if exclusion or direction is None:
                    excluded[exclusion or "conditional_or_unknown_direction"] += 1
                else:
                    roads.append(Road(obj.id, points, tags, direction, access))
            if cliff:
                clipped = line if prepared.covers(line) else line.intersection(region)
                for i, fragment in enumerate(parts(clipped, "LineString")):
                    if fragment.length:
                        collector.cliffs.append((f"w{obj.id}_{i}", fragment, {
                            **osm_object("way", obj.id),
                            **layer_metadata(OSM_SOURCE, "OSM cliff/earth-bank way clipped to regional boundary", "medium", "observed"),
                            "kind": "cliff" if tags.get("natural") == "cliff" else "earth_bank",
                        }))
            if poi:
                if points[0][0] == points[-1][0] and len(points) >= 4:
                    collector.add_polygon("way", obj.id, tags, polygonal(Polygon(coordinates)))
                else:
                    clipped = line if prepared.covers(line) else line.intersection(region)
                    fragments = list(parts(clipped, "LineString"))
                    if fragments:
                        segment = max(fragments, key=lambda part: part.length)
                        collector.add_poi("way", obj.id, tags, segment.interpolate(0.5, normalized=True),
                                          "midpoint of longest in-region OSM line fragment", "inferred")
        elif obj.is_relation():
            if tags.get("type") in {"restriction", "restriction:motorcar", "restriction:motor_vehicle"}:
                restrictions.append({
                    **osm_object("relation", obj.id),
                    **layer_metadata(OSM_SOURCE, "OSM turn restriction relation", "high", "observed"),
                    "tags": tags,
                    "members": [{"type": m.type, "ref": m.ref, "role": m.role} for m in obj.members],
                })
        elif obj.is_area():
            osm_type = "way" if obj.from_way() else "relation"
            ref = obj.orig_id()
            key = osm_key(osm_type, ref)
            sor, zone, residential = area_layers(key, tags)
            if not (sor or zone or residential or (osm_type == "relation" and any(poi_kinds(tags)))):
                continue
            try:
                geometry = from_wkb(bytes.fromhex(factory.create_multipolygon(obj)))
            except osmium.InvalidLocationError:
                excluded["area_missing_location"] += 1
                continue
            except RuntimeError as error:
                if not str(error).startswith("invalid area"):
                    raise
                excluded["invalid_osm_area"] += 1
                continue
            geometry = polygonal(geometry)
            if not geometry.is_empty and prepared.intersects(geometry):
                collector.add_polygon(osm_type, ref, tags, geometry)
    road_refs = {road.ref for road in roads}
    restrictions = [
        item for item in restrictions
        if any(m["type"] == "w" and m["ref"] in road_refs for m in item["members"])
    ]
    return roads, blocked, collector, sorted(restrictions, key=lambda item: item["osm_id"]), excluded, towers


def build(pbf, staging, pbf_info, cells=None, dem=None, report_path=DATASET):
    region = read_boundary(pbf)
    print(f"Boundary {REGION_ISO} {region.bounds}", flush=True)
    reported = ReportedPlaces(load_reports(report_path) if report_path else {})
    roads, blocked, collector, restrictions, excluded, towers = collect(pbf, region, reported)
    print(f"Read {len(roads)} road candidates", flush=True)
    coverage, terrain = collector.settlements_and_terrain()
    with TerrainShadow(dem) if dem else nullcontext() as shadow:
        coverage.extend(tower_footprints(towers, region, shadow))
        dem_input = shadow.provenance() if shadow else None
    reported_rows = reported.footprints(region)
    cell_rows, skipped_cells = cell_footprints(cells, region) if cells is not None else ([], {})
    if cells is not None and not cell_rows:
        print("OpenCelliD has no usable cells near Mangystau. Using the OSM model.", flush=True)
    attribution = OSM_ATTRIBUTION
    if any(row[2].get("terrain_shadow") for row in coverage):
        attribution += f" | {DEM_CREDIT}"
    if reported_rows:
        attribution += " | Deployment reports cited in reported_coverage.json"
    graph_attribution = f"{attribution} | {CELL_CREDIT}" if cell_rows else attribution
    stats = NetworkStats()
    layer_index = LayerIndex(collector, CoverageIndex(coverage, cell_rows, reported_rows), terrain)
    profiles = ProvenanceProfiles()
    write_collection(staging / "roads.geojson", compact_features(road_features(
        roads, blocked, region, layer_index, stats, excluded,
    ), profiles), attribution=graph_attribution, trailer=profiles.trailer)
    write_collection(staging / "sor.geojson", area_features(collector.sor))
    write_collection(staging / "restricted.geojson", area_features(collector.zones))
    write_collection(staging / "coverage.geojson", area_features(coverage + reported_rows, projected=True), attribution=attribution)
    if cell_rows:
        write_collection(staging / LAYER_NAME, area_features(cell_rows, projected=True), CELL_CREDIT, CELL_LICENSE)
    write_collection(staging / "cliffs.geojson", (feature(*row) for row in sorted(collector.cliffs)))
    for kind in POI_KINDS:
        write_collection(staging / f"poi_{kind}.geojson", collector.poi_features(kind))
    write_json(staging / "region.geojson", boundary_feature(region))
    write_json(staging / "turn_restrictions.json", {
        "license": OSM_LICENSE, "restrictions": restrictions,
        "integration": "raw restrictions for consumers with turn-aware routing",
    })
    report = {
        **stats.report(), "exclusions": dict(excluded), "provenance_profiles": len(profiles.profiles),
        "cliffs": len(collector.cliffs), "sor": len(collector.sor), "restricted_zones": len(collector.zones),
        "coverage_buffers": len(coverage) + len(cell_rows) + len(reported_rows), "turn_restrictions": len(restrictions),
        "coverage_models": dict(Counter(props["model"] for _, _, props in coverage + cell_rows + reported_rows)),
        "coverage_tower_evidence": dict(Counter(props["tower_evidence"] for _, _, props in coverage
                                                if props["model"] == "osm_tower")),
        "coverage_towers_with_terrain": sum(props.get("terrain_shadow", False) for _, _, props in coverage),
        "poi": {kind: len(collector.poi[kind]) for kind in POI_KINDS},
    }
    write_json(staging / "connectivity.json", report)
    outputs = {path.name: file_info(path) for path in sorted(staging.iterdir())}
    inputs = {
        "pbf": {**pbf_info, "url": PBF_URL, "snapshot_at": SNAPSHOT_AT},
        "restricted_rules.json": file_info(RULES),
    }
    if dem_input:
        inputs["coverage_dem"] = dem_input
    if report_path:
        inputs["reported_coverage"] = {
            **file_info(report_path), "path": REPORT_SOURCE.as_posix(), "reports": len(reported.reports),
            "geolocated": len(reported_rows), "unresolved": len(reported.reports) - len(reported_rows),
        }
    if cells is not None:
        inputs["opencellid"] = {
            **file_info(cells), "url": DOWNLOAD_URL, "license": CELL_LICENSE,
            "attribution": CELL_CREDIT, "retained_cells": len(cell_rows), "rejected": skipped_cells,
        }
    coverage_layers = {"coverage.geojson": {"license": OSM_LICENSE, "attribution": attribution}}
    if cell_rows:
        coverage_layers[LAYER_NAME] = {"license": CELL_LICENSE, "attribution": CELL_CREDIT}
    write_json(staging / "geo-build.json", {
        "region": {"iso3166_2": REGION_ISO, "osm_relation": REGION_RELATION},
        "inputs": inputs,
        "coverage": {
            "graph_attribution": graph_attribution,
            "method": "majority of edge length in the union of inferred footprints",
            "confidence": "low",
            "layers": coverage_layers,
        },
        "outputs": outputs,
    })
    print(f"Graph {report['directed_edges']} edges, {report['nodes']} nodes, SHA-256 {outputs['roads.geojson']['sha256']}",
          flush=True)


def main():
    parser = argparse.ArgumentParser(description="Build deterministic Mangystau GeoJSON from the pinned Geofabrik PBF")
    parser.add_argument("--pbf", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--cells", type=Path, help="OpenCelliD CSV or CSV.GZ; takes precedence over OPENCELLID_TOKEN")
    parser.add_argument("--dem", type=Path, help="optional directory of Copernicus GLO-30 elevation tiles")
    parser.add_argument("--no-reports", action="store_true", help="rebuild without reported coverage for comparisons")
    args = parser.parse_args()
    pbf_info = file_info(args.pbf)
    if pbf_info["sha256"] != PBF_SHA256:
        parser.error(f"Unexpected PBF SHA-256 {pbf_info['sha256']}; expected {PBF_SHA256}")
    args.output.mkdir(parents=True, exist_ok=True)
    try:
        cells = resolve_export(args.cells, args.output / "inputs")
    except ValueError as error:
        parser.error(str(error))
    with TemporaryDirectory(prefix="geo-stage-", dir=args.output) as temporary:
        staging = Path(temporary)
        build(args.pbf, staging, pbf_info, cells, args.dem, None if args.no_reports else DATASET)
        has_cell_layer = (staging / LAYER_NAME).is_file()
        for path in sorted(staging.iterdir()):
            if path.name != "geo-build.json":
                path.replace(args.output / path.name)
        if not has_cell_layer:
            (args.output / LAYER_NAME).unlink(missing_ok=True)
        (staging / "geo-build.json").replace(args.output / "geo-build.json")


if __name__ == "__main__":
    main()
