"""Validate cached terrain archives, tile coverage and sample payloads."""

import argparse
import gzip
import io
import json
from pathlib import Path

import mapbox_vector_tile
from PIL import Image, ImageStat
from pmtiles.reader import MmapSource, Reader, all_tiles
from pmtiles.tile import Compression, TileType

from terrain_sources import describe
from terrain_tiles import detail_tiles, rectangle_tiles, xy


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_archive(path, asset, manifest):
    bounds = manifest["bbox"]
    sites = manifest["detail"]["sites"]
    radius = manifest["detail"]["window_half_width_km"]
    region_min, region_max = asset["zooms"]["bbox"]
    detail_min, detail_max = asset["zooms"]["key_sites"]
    expected = {
        **{z: rectangle_tiles(bounds, z) for z in range(region_min, region_max + 1)},
        **{z: detail_tiles(sites, radius, z) for z in range(detail_min, detail_max + 1)},
    }
    counts = {str(z): len(tiles) for z, tiles in expected.items()}
    require(counts == asset["zooms"]["tile_counts"], f"{path.name}: manifest tile counts")
    require(describe(path) == {key: asset[key] for key in ("bytes", "sha256")},
            f"{path.name}: manifest digest")

    vector = asset["format"] == "mvt"
    with path.open("rb") as stream:
        get_bytes = MmapSource(stream)
        reader = Reader(get_bytes)
        header = reader.header()
        tile_type = TileType.MVT if vector else TileType.WEBP
        compression = Compression.GZIP if vector else Compression.NONE
        require(header["tile_type"] == tile_type and header["tile_compression"] == compression,
                f"{path.name}: header tile format")
        require(header["min_zoom"] == min(expected) and header["max_zoom"] == max(expected),
                f"{path.name}: header zooms")
        header_bounds = [header[f"{key}_e7"] for key in ("min_lon", "min_lat", "max_lon", "max_lat")]
        require(header_bounds == [round(value * 1e7) for value in bounds], f"{path.name}: header bounds")
        require(reader.metadata()["attribution"] == asset["attribution"], f"{path.name}: attribution")

        for (z, x, y), data in all_tiles(get_bytes):
            require((x, y) in expected.get(z, ()), f"{path.name}: unexpected or duplicate tile {z}/{x}/{y}")
            expected[z].remove((x, y))
            signature_ok = data.startswith(b"\x1f\x8b") if vector else data[:4] == b"RIFF" and data[8:12] == b"WEBP"
            require(signature_ok, f"{path.name}: invalid payload signature at {z}/{x}/{y}")
        require(all(not tiles for tiles in expected.values()), f"{path.name}: missing coverage")

        for z in (12, 14):
            coordinates = sites["bozzhyra-viewpoint"]["coordinates"]
            data = reader.get(z, *xy(*coordinates, z))
            if vector:
                layer = mapbox_vector_tile.decode(gzip.decompress(data))["contours"]
                elevations = [f["properties"]["ele"] for f in layer["features"]]
                interval = manifest["contour_interval_m"][str(z)]
                require(len(set(elevations)) >= 3 and all(e % interval == 0 for e in elevations),
                        f"{path.name}: invalid contour bands at Bozzhyra z{z}")
            else:
                with Image.open(io.BytesIO(data)) as image:
                    require(image.size == (256, 256) and max(ImageStat.Stat(image).stddev) >= 1,
                            f"{path.name}: invalid or flat raster at Bozzhyra z{z}")
    print(f"{path.name}: {sum(counts.values()):,} tiles, {asset['bytes']:,} bytes, SHA-256 matches")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output", required=True, type=Path, help="Shared .cache/build/geo directory")
    cli.add_argument("--manifest", type=Path, help="Manifest (default: basemap.json in the cache)")
    args = cli.parse_args()
    source = args.manifest or args.output / "basemap.json"
    manifest = json.loads(source.read_text(encoding="utf-8"))
    for asset in manifest["assets"]:
        verify_archive(args.output / Path(asset["path"]).name, asset, manifest)
    total = sum(asset["bytes"] for asset in manifest["assets"])
    require(total == manifest["total_bytes"] <= manifest["budget_bytes"], "basemap bytes exceed budget")
    print(f"Verified {total:,} bytes across {len(manifest['assets'])} archives")


if __name__ == "__main__":
    main()
