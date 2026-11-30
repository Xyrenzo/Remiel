import argparse
import json
from collections import Counter
from pathlib import Path

import osmium
from shapely.geometry import shape
from shapely.prepared import prep

from compact import expand_provenance
from geo_common import GEOD, file_info
from roads import SPEEDS, road_access, road_direction, surface_class, vehicle_attributes

FLAGS = ("offroad", "requires_4wd", "no_coverage", "sor", "open_terrain", "restricted")


def streamed_features(path):
    with path.open(encoding="utf-8") as source:
        header = next(source)
        assert '"type":"FeatureCollection"' in header
        for line in source:
            if line.strip().startswith("]"):
                return
            if line.strip():
                yield json.loads(line.strip().strip(","))
    raise ValueError("Truncated GeoJSON")


def graph_profiles(path):
    marker = '"provenance_profiles":'
    with path.open(encoding="utf-8") as source:
        for line in source:
            if line.startswith(marker):
                return json.loads(line[len(marker):].rstrip().removesuffix("}"))
    raise ValueError("Graph has no provenance profiles")


def check_graph(build, sample_size):
    boundary = shape(json.loads((build / "region.geojson").read_text(encoding="utf-8"))["geometry"])
    # Published coordinates are rounded to 7 decimals (OSM precision).
    region = prep(boundary.buffer(2e-7))
    report = json.loads((build / "connectivity.json").read_text(encoding="utf-8"))
    expected = report["directed_edges"]
    targets = set(round(i * (expected - 1) / (sample_size - 1)) for i in range(sample_size))
    edge_ids, positions, sampled = set(), {}, []
    surfaces, status = Counter(), Counter()
    profiles = graph_profiles(build / "roads.geojson")
    for i, edge in enumerate(streamed_features(build / "roads.geojson")):
        props = edge["properties"]
        props["provenance"] = expand_provenance(props, profiles)
        line = shape(edge["geometry"])
        ref = props["id"]
        assert ref not in edge_ids, ref
        assert line.length > 0 and region.covers(line), ref
        coords = edge["geometry"]["coordinates"]
        # Geometry is simplified (about 5 m) after the length is measured, so it can only be shorter.
        drawn = GEOD.line_length(*zip(*coords)) / 1000
        assert drawn <= props["length_km"] + 0.001, ref
        assert drawn >= props["length_km"] * 0.9 - 0.02, (ref, drawn, props["length_km"])
        for key, pos in (("from", coords[0]), ("to", coords[-1])):
            assert positions.setdefault(props[key], pos) == pos, (ref, props[key])
        for key, entry in props["provenance"].items():
            assert entry["source"] and entry["method"], (ref, key)
            if entry["status"] == "unknown":
                assert entry["value"] is None and entry["confidence"] is None, (ref, key)
            else:
                assert entry["value"] is not None and entry["confidence"] in {"high", "medium", "low"}, (ref, key)
            if key in FLAGS:
                assert props[key] is (entry["value"] is True), (ref, key)
        assert props["surface"] == props["provenance"]["surface"]["value"], ref
        assert props["assumed_speed_kmh"] == SPEEDS.get(props["surface"]), ref
        surfaces[props["surface"] or "unknown"] += 1
        status[props["provenance"]["surface"]["status"]] += 1
        edge_ids.add(ref)
        if i in targets:
            sampled.append(props)
    assert len(edge_ids) == expected and len(positions) == report["nodes"]
    return sampled, {"edges": len(edge_ids), "nodes": len(positions), "surfaces": dict(surfaces), "surface_status": dict(status)}


def check_sample(sample, pbf):
    way_ids = {props["osm_way_id"] for props in sample}
    raw_tags = {}
    objects = osmium.FileProcessor(str(pbf), entities=osmium.osm.WAY)
    for way in objects:
        if way.id in way_ids:
            raw_tags[way.id] = dict(way.tags)
            if len(raw_tags) == len(way_ids):
                break
    assert raw_tags.keys() == way_ids
    for props in sample:
        tags = raw_tags[props["osm_way_id"]]
        ref = props["id"]
        assert road_access(tags)[0] is None, ref
        emitted = {"f": "forward", "r": "reverse"}[ref[-1]]
        assert road_direction(tags)["value"] in {"both", emitted}, ref
        assert surface_class(tags) == (props["surface_src"], props["provenance"]["surface"]), ref
        four_wd, clearance = vehicle_attributes(tags)
        assert (four_wd, clearance) == (props["provenance"]["requires_4wd"], props["provenance"]["high_clearance"]), ref
        print(f"{ref} highway={tags['highway']} surface={tags.get('surface', '—')} "
              f"tracktype={tags.get('tracktype', '—')} → {props['surface']} ({props['surface_conf']})")
    return len(sample)


def main():
    parser = argparse.ArgumentParser(description="Check generated graph invariants, output checksums, and 20 edges against source ways")
    parser.add_argument("--build", type=Path, required=True)
    parser.add_argument("--pbf", type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads((args.build / "geo-build.json").read_text(encoding="utf-8"))
    actual = file_info(args.pbf)
    assert all(actual[k] == manifest["inputs"]["pbf"][k] for k in actual)
    for name, expected in manifest["outputs"].items():
        assert file_info(args.build / name) == expected, name
    sample, counts = check_graph(args.build, 20)
    checked = check_sample(sample, args.pbf)
    print(json.dumps({**counts, "source_edges_checked": checked}, sort_keys=True))


if __name__ == "__main__":
    main()
