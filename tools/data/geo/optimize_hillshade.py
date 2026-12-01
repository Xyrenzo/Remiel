"""Build a smaller, pixel-identical copy of an existing hillshade PMTiles archive."""

import argparse
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from io import BytesIO
from itertools import islice
from mmap import ACCESS_READ, mmap
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from pmtiles import writer
from pmtiles.reader import Reader, all_tiles
from pmtiles.tile import Compression, TileType, zxy_to_tileid


@lru_cache(maxsize=128)
def reencode(tile):
    with Image.open(BytesIO(tile)) as image:
        if image.format != "WEBP" or image.n_frames != 1:
            raise ValueError("Hillshade tiles must be static WebP images")
        if any(key in image.info for key in ("icc_profile", "exif", "xmp")):
            return tile
        encoded = BytesIO()
        image.convert("RGBA").save(encoded, "WEBP", lossless=True, quality=100, method=6, exact=True)
    return min(tile, encoded.getvalue(), key=len)


def pixels(tile):
    with Image.open(BytesIO(tile)) as image:
        rgba = image.convert("RGBA")
        return rgba.size, rgba.tobytes()


def verify(source, candidate, header, metadata):
    reader = Reader(candidate)
    candidate_header = reader.header()
    preserved = (
        "tile_type", "tile_compression", "min_zoom", "max_zoom", "center_zoom",
        "min_lon_e7", "min_lat_e7", "max_lon_e7", "max_lat_e7", "center_lon_e7", "center_lat_e7",
        "addressed_tiles_count",
    )
    if reader.metadata() != metadata or any(candidate_header[key] != header[key] for key in preserved):
        raise ValueError("Hillshade metadata or coverage changed")

    count = 0
    for (original_key, original_tile), (new_key, new_tile) in zip(all_tiles(source), all_tiles(candidate), strict=True):
        if original_key != new_key:
            raise ValueError(f"Tile address changed at {original_key}")
        if original_tile != new_tile and pixels(original_tile) != pixels(new_tile):
            raise ValueError(f"Decoded pixels changed at {original_key}")
        count += 1
    if count != header["addressed_tiles_count"]:
        raise ValueError("Hillshade tile count does not match the archive header")
    return count


def optimize(source, output, workers):
    if output.exists():
        raise FileExistsError(f"Output already exists: {output}")

    with source.open("rb") as file, mmap(file.fileno(), 0, access=ACCESS_READ) as original:
        read = lambda offset, length: original[offset:offset + length]
        reader = Reader(read)
        header = reader.header()
        if header["tile_type"] != TileType.WEBP or header["tile_compression"] != Compression.NONE:
            raise ValueError("Expected a PMTiles archive containing WebP tiles without outer tile compression")
        if header["addressed_tiles_count"] == 0:
            raise ValueError("Hillshade archive has no tiles")
        metadata = reader.metadata()

        with TemporaryDirectory(prefix="hillshade-", dir=output.parent) as working:
            staged = Path(working) / output.name
            with writer.write(staged) as archive, ProcessPoolExecutor(max_workers=workers) as pool:
                tiles = all_tiles(read)
                while batch := list(islice(tiles, workers * 8)):
                    tiles_to_encode = (tile for _, tile in batch)
                    for (key, _), encoded in zip(batch, pool.map(reencode, tiles_to_encode, chunksize=4), strict=True):
                        archive.write_tile(zxy_to_tileid(*key), encoded)
                archive.finalize(header.copy(), metadata)

            with staged.open("rb") as candidate, mmap(candidate.fileno(), 0, access=ACCESS_READ) as mapped:
                size = len(mapped)
                if size >= len(original):
                    print(f"No size reduction ({len(original):,} to {size:,} bytes). Kept the original archive.")
                    return
                count = verify(read, lambda offset, length: mapped[offset:offset + length], header, metadata)

            # Publish the verified file atomically and fail if another process already wrote the output.
            os.link(staged, output)
            print(f"{count:,} tile addresses and RGBA pixels verified")
            print(f"{len(original):,} to {size:,} bytes (saved {len(original) - size:,})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Existing hillshade PMTiles")
    parser.add_argument("output", type=Path, help="New PMTiles path in an existing directory")
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 1))
    args = parser.parse_args()
    optimize(args.source, args.output, args.workers)
