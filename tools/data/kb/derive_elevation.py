"""Samples Copernicus DEM GLO-30 at KB places. Output: data/kb/raw/elevation.json (committed).

usage: python -X utf8 tools/data/kb/derive_elevation.py <dem tile dir> [--kb data/kb/places.jsonl]

Needs rasterio and numpy (the geo build venv has both). The DEM is a surface model: values include
buildings and are smoothed over 30 m cells, so they are not surveyed heights.
"""
import argparse
import hashlib
import json
import math
import os

import numpy as np
import rasterio
from rasterio.windows import Window

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
RADIUS_M = 500
TYPES = {"sacred_site", "natural_landmark", "viewpoint", "attraction", "museum", "heritage_site", "settlement"}
# A label point of a vast area, a bay or a depression is not where its height or depth is (the Karagiye
# point is on the rim: +97 m, while the published floor is -132 m).
SKIP = {"ustyurt-plateau", "dead-kultuk", "kaydak-inlet", "karagiye", "karynzharyk", "karaganye-batyr-lake"}


def tile_name(lon, lat):
    return f"Copernicus_DSM_COG_10_N{math.floor(lat):02d}_00_E{math.floor(lon):03d}_00_DEM.tif"


def sample(tiles, lon, lat):
    """Height at the point and the extremes within RADIUS_M, merged over the tiles the circle touches."""
    dlat = RADIUS_M / 111_320
    dlon = dlat / math.cos(math.radians(lat))
    names = sorted({tile_name(lon + x, lat + y) for x in (-dlon, 0, dlon) for y in (-dlat, 0, dlat)})
    point, low, high, used = None, math.inf, -math.inf, []
    for name in names:
        path = os.path.join(tiles, name)
        if not os.path.exists(path):
            if name == tile_name(lon, lat):
                return None
            continue
        with rasterio.open(path) as src:
            row, col = src.index(lon, lat)
            ry = int(math.ceil(dlat / abs(src.res[1])))
            rx = int(math.ceil(dlon / abs(src.res[0])))
            r0, r1 = max(0, row - ry), min(src.height, row + ry + 1)
            c0, c1 = max(0, col - rx), min(src.width, col + rx + 1)
            if r0 >= r1 or c0 >= c1:
                continue
            data = src.read(1, window=Window(c0, r0, c1 - c0, r1 - r0)).astype(float)
            rows, cols = np.mgrid[r0:r1, c0:c1]
            xs = src.transform.c + (cols + 0.5) * src.transform.a
            ys = src.transform.f + (rows + 0.5) * src.transform.e
            inside = np.hypot((xs - lon) / dlon, (ys - lat) / dlat) <= 1
            if src.nodata is not None:
                inside &= data != src.nodata
            if inside.any():
                low, high = min(low, data[inside].min()), max(high, data[inside].max())
                used.append(name)
            if name == tile_name(lon, lat) and 0 <= row < src.height and 0 <= col < src.width:
                point = float(src.read(1, window=Window(col, row, 1, 1))[0, 0])
    if point is None:
        return None
    return {"point_m": round(point), "min_m": round(low), "max_m": round(high), "tiles": used}


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tiles")
    ap.add_argument("--kb", default=os.path.join(ROOT, "data/kb/places.jsonl"))
    ap.add_argument("--out", default=os.path.join(HERE, "..", "..", "..", "data/kb/raw/elevation.json"))
    args = ap.parse_args()
    places = [json.loads(line) for line in open(args.kb, encoding="utf-8")]
    result, used = {}, set()
    for p in places:
        if p["type"] not in TYPES or p["id"] in SKIP or not p["coordinates"]:
            continue
        if p["type"] == "settlement" and not p["flags"]["key_place"]:
            continue
        found = sample(args.tiles, *p["coordinates"])
        if found:
            used.update(found["tiles"])
            result[p["id"]] = {"coordinates": p["coordinates"], **found}
    doc = {"source": "https://copernicus-dem-30m.s3.amazonaws.com", "dataset": "Copernicus DEM GLO-30",
           "radius_m": RADIUS_M, "tiles": {n: sha256(os.path.join(args.tiles, n)) for n in sorted(used)},
           "places": dict(sorted(result.items()))}
    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    print(f"{len(result)} places, {len(used)} tiles")


if __name__ == "__main__":
    main()
