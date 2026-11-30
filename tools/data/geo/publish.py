"""Copy one verified build into data/geo and write data/manifests/geo.json (deterministic)."""
import argparse
import gzip
import io
import json
import shutil
from pathlib import Path

from geo_common import OSM_ATTRIBUTION, OSM_LICENSE, PBF_URL, SNAPSHOT_AT, file_info
from import_opencellid import LAYER_NAME

REPO = Path(__file__).resolve().parents[3]
GRAPH = "roads.geojson"
TILES = "mangystau.pmtiles"
TILES_BUILD = "https://build.protomaps.com/20261128.pmtiles"
GIT_LIMIT = 5_000_000


def gzip_bytes(data):
    buffer = io.BytesIO()
    # No file name and a zero mtime keep the archive reproducible.
    with gzip.GzipFile(filename="", mode="wb", fileobj=buffer, compresslevel=9, mtime=0) as out:
        out.write(data)
    return buffer.getvalue()


def publish(build, repo):
    report = json.loads((build / "geo-build.json").read_text(encoding="utf-8"))
    target = repo / "data" / "geo"
    for name, expected in sorted(report["outputs"].items()):
        source = build / name
        if file_info(source) != expected:
            raise ValueError(f"{name} does not match geo-build.json; rebuild before publishing")
        if name != GRAPH and expected["bytes"] > GIT_LIMIT:
            raise ValueError(f"{name} is over {GIT_LIMIT} bytes; do not commit it")
    packed_data = gzip_bytes((build / GRAPH).read_bytes())
    if len(packed_data) > GIT_LIMIT:
        raise ValueError(f"{GRAPH}.gz is over {GIT_LIMIT} bytes; do not commit it")
    tiles = file_info(build / TILES)
    target.mkdir(parents=True, exist_ok=True)
    files = {}
    for name, expected in sorted(report["outputs"].items()):
        if name == GRAPH:
            packed = target / f"{GRAPH}.gz"
            packed.write_bytes(packed_data)
            files[f"data/geo/{packed.name}"] = file_info(packed)
        else:
            shutil.copyfile(build / name, target / name)
            files[f"data/geo/{name}"] = expected
    if LAYER_NAME not in report["outputs"]:
        (target / LAYER_NAME).unlink(missing_ok=True)
    shutil.copyfile(build / "geo-build.json", target / "geo-build.json")
    (target / ".gitignore").write_text(f"# Unpacked by tools/data/geo/materialize.ts\n{GRAPH}\n",
                                       encoding="utf-8", newline="\n")
    connectivity = json.loads((build / "connectivity.json").read_text(encoding="utf-8"))
    manifest = {
        "schema_version": 1,
        "data_date": SNAPSHOT_AT[:10],
        "snapshot_at": SNAPSHOT_AT,
        "attribution": report.get("coverage", {}).get("graph_attribution", OSM_ATTRIBUTION),
        "license": OSM_LICENSE,
        "region": report["region"],
        "inputs": {**report["inputs"], "pbf": {**report["inputs"]["pbf"], "url": PBF_URL}},
        "graph": {
            "packed": f"data/geo/{GRAPH}.gz", "unpacked": f"data/geo/{GRAPH}",
            **report["outputs"][GRAPH],
            "directed_edges": connectivity["directed_edges"], "nodes": connectivity["nodes"],
        },
        "files": files,
        "assets": [{
            "path": f"tiles/{TILES}", "cachePath": f"build/geo/{TILES}", **tiles,
            "license": "ODbL-1.0 (Produced Work); basemap schema by Protomaps",
            "source": f"pmtiles extract of {TILES_BUILD}, z0-14, KZ-47 polygon. © OpenStreetMap contributors",
            "targets": ["tiles"],
        }],
    }
    if "coverage" in report:
        manifest["coverage"] = report["coverage"]
    path = repo / "data" / "manifests" / "geo.json"
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                    encoding="utf-8", newline="\n")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, required=True)
    parser.add_argument("--repo", type=Path, default=REPO)
    args = parser.parse_args()
    manifest = publish(args.build, args.repo)
    print(f"Published {len(manifest['files'])} files; graph {manifest['graph']['sha256']}")


if __name__ == "__main__":
    main()
