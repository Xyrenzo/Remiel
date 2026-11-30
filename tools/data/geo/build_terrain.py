"""Build the offline Mangystau hillshade, contours and 2016 satellite PMTiles."""

import argparse
from contextlib import ExitStack
import json
from pathlib import Path
import sys
import tempfile

from pmtiles import writer
from pmtiles.tile import Compression, TileType

from terrain_satellite import EOX_CREDIT, EOX_LAYER, EOX_LICENSE, EOX_WMS, render_satellite
from terrain_sources import DEM_BUCKET, DEM_CREDIT, DEM_LICENSE, DETAIL_KM, ROOT, acquire_dem, describe, detail_sites, region_bounds
from terrain_tiles import INTERVALS, make_mosaic, render_terrain


LIMIT = 1_600_000_000
MANIFEST = ROOT / "data/manifests/basemap.json"
STYLE = "apps/mobile/public/map/style-topo.json"
EOX_NOTICE = "https://eox.at/2017/08/sentinel-2-global-cloudless-mosaic/"
EOX_TERMS = "https://cloudless.eox.at/documentation/faq"
DEM_SOURCE = "Copernicus GLO-30 Public (2021 AWS release)"
DEM_TERMS = (
    "https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/"
    "resources/license/License-COPDEM-30.pdf"
)
DEM_NOTICE = (
    "The organisations in charge of the Copernicus programme by law or by delegation "
    "do not incur any liability for any use of the Copernicus WorldDEM-30"
)
EOX_SOURCE = "EOxCloudless 2016, rendered WMS layer s2cloudless_3857"


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                         encoding="utf-8", newline="\n")
    temporary.replace(path)


def archive_header(bounds, tile_type, compression):
    west, south, east, north = bounds
    return {
        "tile_type": tile_type, "tile_compression": compression,
        "min_lon_e7": round(west * 1e7), "min_lat_e7": round(south * 1e7),
        "max_lon_e7": round(east * 1e7), "max_lat_e7": round(north * 1e7),
        "center_lon_e7": round((west + east) * 0.5 * 1e7),
        "center_lat_e7": round((south + north) * 0.5 * 1e7), "center_zoom": 8,
    }


def asset(path, source, license_url, credit, counts, region_max):
    filename = path.name.removesuffix(".part")
    label = filename.removeprefix("mangystau-").removesuffix(".pmtiles")
    return {
        "path": f"tiles/{filename}", "cachePath": f"build/geo/{filename}",
        **describe(path), "source": source, "license": license_url, "attribution": credit,
        "targets": ["tiles"], "format": "mvt" if label == "contours" else "webp",
        "zooms": {
            "bbox": [min(counts), region_max], "key_sites": [region_max + 1, max(counts)],
            "tile_counts": counts,
        },
    }


def check_asset(candidate, pinned):
    if pinned is None:
        return
    reference = next(item for item in pinned["assets"] if item["path"] == candidate["path"])
    for key in ("bytes", "sha256"):
        if reference[key] != candidate[key]:
            raise ValueError(f"{candidate['path']} differs from pinned {key}: {candidate[key]}")


def build_dem(output, cache, bounds, sites, workers, pinned):
    hillshade = output / "mangystau-hillshade.pmtiles.part"
    contour = output / "mangystau-contours.pmtiles.part"
    files, absent = acquire_dem(cache / "dem", bounds, workers,
                                None if pinned is None else pinned["inputs"]["dem"]["tiles"])
    mosaic = output / "terrain" / "copernicus.vrt"
    make_mosaic(files.values(), mosaic)
    with ExitStack() as stack:
        shade_writer = stack.enter_context(writer.write(hillshade))
        contour_writer = stack.enter_context(writer.write(contour))
        counts = render_terrain(mosaic, bounds, sites, DETAIL_KM, workers, (shade_writer, contour_writer))
        shade_writer.finalize(archive_header(bounds, TileType.WEBP, Compression.NONE), {
            "name": "Mangystau relief", "attribution": DEM_CREDIT, "format": "webp",
        })
        contour_writer.finalize(archive_header(bounds, TileType.MVT, Compression.GZIP), {
            "name": "Mangystau elevation contours", "attribution": DEM_CREDIT, "format": "pbf",
            "vector_layers": [{
                "id": "contours", "minzoom": 6, "maxzoom": 14,
                "fields": {"ele": "Number", "index": "Boolean"},
            }],
        })
    assets = [asset(file, DEM_SOURCE, DEM_LICENSE, DEM_CREDIT, counts, 13) for file in (hillshade, contour)]
    for file, candidate in zip((hillshade, contour), assets):
        check_asset(candidate, pinned)
        file.replace(file.with_suffix(""))
    return {
        "assets": assets,
        "input": {"source": DEM_SOURCE, "endpoint": DEM_BUCKET, "license": DEM_LICENSE,
                  "attribution": DEM_CREDIT, "vertical_datum": "EGM2008",
                  "tiles": {key: describe(file) for key, file in files.items()},
                  "absent_from_public_catalog": absent},
    }


def build_eox(output, cache, bounds, sites, pinned):
    satellite = output / "mangystau-satellite-2016.pmtiles.part"
    with writer.write(satellite) as archive:
        counts, inputs = render_satellite(
            cache / "eox-2016", bounds, sites, DETAIL_KM, archive,
            None if pinned is None else pinned["inputs"]["satellite"]["wms_blocks"],
        )
        archive.finalize(archive_header(bounds, TileType.WEBP, Compression.NONE), {
            "name": "Mangystau Sentinel-2 cloudless 2016", "attribution": EOX_CREDIT, "format": "webp",
        })
    candidate = asset(satellite, EOX_SOURCE, EOX_LICENSE, EOX_CREDIT, counts, 12)
    check_asset(candidate, pinned)
    satellite.replace(satellite.with_suffix(""))
    return {
        "assets": [candidate],
        "input": {"source": EOX_SOURCE, "endpoint": EOX_WMS, "wms_layer": EOX_LAYER,
                  "license": EOX_LICENSE, "attribution": EOX_CREDIT, "licensor_notice": EOX_NOTICE,
                  "endpoint_terms": EOX_TERMS, "wms_blocks": inputs},
    }


def style_wiring():
    """List what the app must register: each archive of the style and the layers drawing it."""
    style = json.loads((ROOT / STYLE).read_text(encoding="utf-8"))
    wiring = {}
    for key, source in style["sources"].items():
        wiring[key] = {
            "type": source["type"],
            "archive": source["url"].removeprefix("pmtiles://") if "url" in source else None,
            "layers": [layer["id"] for layer in style["layers"] if layer.get("source") == key],
        }
    return {
        "path": STYLE, "sources": wiring,
        "missing_tile_handling": (
            "hillshade, contours and satellite have sparse detail zooms: the PMTiles protocol handler "
            "must reject an absent tile with status 404 so MapLibre draws the parent tile"
        ),
        "hidden_by_default": [
            layer["id"] for layer in style["layers"]
            if layer.get("layout", {}).get("visibility") == "none"
        ],
    }


def publish_manifest(output, bounds, sites, manifest):
    reports = {
        layer: json.loads((output / "terrain" / f"{layer}.json").read_text(encoding="utf-8"))
        for layer in ("dem", "satellite")
    }
    assets = sorted((a for report in reports.values() for a in report["assets"]), key=lambda a: a["path"])
    for item in assets:
        # The release packer uses an asset's source string for its attribution column.
        item["source"] = f'{item["source"]}. {item["attribution"]}'
        path = output / Path(item["path"]).name
        if describe(path) != {key: item[key] for key in ("bytes", "sha256")}:
            raise ValueError(f"Archive does not match its build report: {path}")
    total = sum(item["bytes"] for item in assets)
    if total > LIMIT:
        raise ValueError(f"Basemap {total:,} bytes exceeds {LIMIT:,}-byte budget")
    write_json(manifest, {
        "schema_version": 1, "bbox": bounds, "region": "KZ-47", "total_bytes": total,
        "budget_bytes": LIMIT, "assets": assets,
        "build": {
            "script": "tools/data/geo/build_terrain.py", "python": "3.14",
            "dependencies": "tools/data/geo/requirements-terrain.lock",
        },
        "inputs": {layer: report["input"] for layer, report in reports.items()},
        "copernicus_license": {"url": DEM_TERMS, "distribution_notice": DEM_NOTICE},
        "detail": {"window_half_width_km": DETAIL_KM, "sites": sites},
        "contour_interval_m": INTERVALS, "style": style_wiring(),
    })
    print(f"{total:,} bytes across {len(assets)} archives; manifest: {manifest}", flush=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output", required=True, type=Path, help="Shared .cache/build/geo directory")
    cli.add_argument("--input-cache", type=Path, help="Reuse downloaded sources from this directory")
    cli.add_argument("--layer", choices=("all", "dem", "satellite", "manifest"), default="all")
    cli.add_argument("--workers", choices=range(1, 6), type=int, default=4)
    cli.add_argument("--manifest", type=Path, help="Manifest output (default: basemap.json in the cache)")
    args = cli.parse_args()
    if sys.version_info[:2] != (3, 14):
        cli.error("Use Python 3.14, whose gzip defaults to reproducible headers")

    output = args.output.resolve()
    work_dir = output / "terrain"
    work_dir.mkdir(parents=True, exist_ok=True)
    tempfile.tempdir = str(work_dir)
    cache = (args.input_cache or work_dir).resolve()
    pinned = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else None
    bounds = region_bounds()
    sites = detail_sites()
    if args.layer in ("all", "dem"):
        write_json(work_dir / "dem.json", build_dem(output, cache, bounds, sites, args.workers, pinned))
    if args.layer in ("all", "satellite"):
        write_json(work_dir / "satellite.json", build_eox(output, cache, bounds, sites, pinned))
    if args.layer in ("all", "manifest"):
        publish_manifest(output, bounds, sites, args.manifest or output / "basemap.json")


if __name__ == "__main__":
    main()
