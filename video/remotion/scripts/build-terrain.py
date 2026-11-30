"""DEM -> float32 heightmap (.bin + .json) and satellite mosaic (.jpg) for the video's 3D scenes.

Inputs (read-only): Copernicus DEM GLO-30 VRT and the EOxCloudless 2016 PMTiles extract from the
REMIEL build cache. Outputs go to video/remotion/public/geo/ (gitignored, regenerate with this script).

  <venv-with-rasterio>/python.exe video/remotion/scripts/build-terrain.py
"""
import io
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.windows import from_bounds
from PIL import Image

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
CACHE = Path("C:/Users/kwezz/.t3/projects/remiel/.cache")
VRT = CACHE / "build/geo/terrain/copernicus.vrt"
PMT = CACHE / "build/geo/mangystau-satellite-2016.pmtiles"
PMEXE = CACHE / "bin/pmtiles.exe"
OUT = HERE.parent / "public/geo"
OUT.mkdir(parents=True, exist_ok=True)

AREAS = {
    # name: (west, south, east, north, grid_w, grid_h, tile_zoom, tex_max_w)
    "region": (50.85, 42.95, 54.55, 44.05, 1280, 480, 11, 4096),
    "bozzhyra": (53.98, 43.30, 54.30, 43.52, 640, 560, 13, 2560),
}


def lon2x(lon, z):
    return (lon + 180.0) / 360.0 * 2 ** z


def lat2y(lat, z):
    r = math.radians(lat)
    return (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * 2 ** z


def tile(z, x, y):
    res = subprocess.run([str(PMEXE), "tile", "-q", str(PMT), str(z), str(x), str(y)], capture_output=True)
    if res.returncode != 0 or not res.stdout:
        return None
    try:
        return Image.open(io.BytesIO(res.stdout)).convert("RGB")
    except Exception:
        return None


def mosaic(w, s, e, n, z, tex_w):
    x0, x1 = int(lon2x(w, z)), int(lon2x(e, z))
    y0, y1 = int(lat2y(n, z)), int(lat2y(s, z))
    cols, rows = x1 - x0 + 1, y1 - y0 + 1
    big = Image.new("RGB", (cols * 256, rows * 256), (30, 34, 36))
    missing = 0
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            im = tile(z, tx, ty)
            if im is None:
                # fall back to a lower zoom tile, upscaled
                pz, sc = z - 1, 2
                im2 = tile(pz, tx // sc, ty // sc)
                if im2 is not None:
                    ox, oy = (tx % sc) * 128, (ty % sc) * 128
                    im = im2.crop((ox, oy, ox + 128, oy + 128)).resize((256, 256), Image.BICUBIC)
                else:
                    missing += 1
                    continue
            big.paste(im, ((tx - x0) * 256, (ty - y0) * 256))
    # reproject mercator mosaic -> equirectangular bbox
    tex_h = int(round(tex_w * (n - s) / ((e - w) * math.cos(math.radians((n + s) / 2)))))
    arr = np.asarray(big)
    lons = np.linspace(w, e, tex_w)
    lats = np.linspace(n, s, tex_h)
    px = ((lon2x(lons, z) - x0) * 256).clip(0, arr.shape[1] - 1).astype(np.int32)
    py = np.array([(lat2y(la, z) - y0) * 256 for la in lats]).clip(0, arr.shape[0] - 1).astype(np.int32)
    out = arr[py[:, None], px[None, :]]
    print(f"  tiles {cols}x{rows} z{z}, missing {missing}, texture {tex_w}x{tex_h}")
    return Image.fromarray(out)


def main():
    meta = {}
    with rasterio.open(VRT) as ds:
        for name, (w, s, e, n, gw, gh, z, tex_w) in AREAS.items():
            print(name)
            win = from_bounds(w, s, e, n, ds.transform)
            h = ds.read(1, window=win, out_shape=(gh, gw), resampling=Resampling.bilinear, boundless=True, fill_value=-28).astype(np.float32)
            nod = ds.nodata
            if nod is not None:
                h[h == nod] = -28.0
            h[~np.isfinite(h)] = -28.0
            h = np.maximum(h, -140.0)  # keep the Karagiye depression (−132 m)
            (OUT / f"{name}-height.bin").write_bytes(h.astype("<f4").tobytes())
            if not (OUT / f"{name}-sat.jpg").exists():
                img = mosaic(w, s, e, n, z, tex_w)
                img.save(OUT / f"{name}-sat.jpg", quality=88)
            km_w = (e - w) * 111.32 * math.cos(math.radians((n + s) / 2))
            km_h = (n - s) * 110.57
            meta[name] = dict(west=w, south=s, east=e, north=n, gridW=gw, gridH=gh, kmW=km_w, kmH=km_h,
                              minH=float(h.min()), maxH=float(h.max()))
            print(f"  heights {h.min():.0f}..{h.max():.0f} m, {km_w:.0f}x{km_h:.0f} km")
    (HERE.parent / "src/data/terrain.json").write_text(json.dumps(meta, indent=1))


if __name__ == "__main__":
    sys.exit(main())
