"""Sample Copernicus DSM tiles on the XYZ grid and encode relief and contours."""

from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import gzip
import io
import math
import os
from xml.etree.ElementTree import Element, SubElement, ElementTree

for variable in ("GDAL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[variable] = "1"

import contourpy
import mapbox_vector_tile
import numpy as np
from PIL import Image
from pmtiles.tile import zxy_to_tileid
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT


RADIUS = 6378137
ORIGIN = math.pi * RADIUS
TILE_SIZE = 256
BLOCK = 4
NODATA = -9999.0
INTERVALS = {z: 100 if z <= 8 else 50 if z <= 11 else 10 for z in range(6, 15)}


def mercator(lon, lat):
    return RADIUS * math.radians(lon), RADIUS * math.asinh(math.tan(math.radians(lat)))


def tile_span(z):
    return 2 * ORIGIN / (1 << z)


def xy(lon, lat, z):
    x, y = mercator(lon, lat)
    span = tile_span(z)
    return math.floor((x + ORIGIN) / span), math.floor((ORIGIN - y) / span)


def rectangle_tiles(bounds, z):
    west, south, east, north = bounds
    left, top = xy(west, north, z)
    right, bottom = xy(east, south, z)
    return {(x, y) for x in range(left, right + 1) for y in range(top, bottom + 1)}


def detail_tiles(sites, radius_km, z):
    tiles = set()
    for site in sites.values():
        lon, lat = site["coordinates"]
        lat_delta = math.degrees(radius_km * 1000 / RADIUS)
        lon_delta = lat_delta / math.cos(math.radians(lat))
        tiles.update(rectangle_tiles(
            (lon - lon_delta, lat - lat_delta, lon + lon_delta, lat + lat_delta), z
        ))
    return tiles


def tile_blocks(tiles, z, block_size=BLOCK):
    groups = defaultdict(list)
    for x, y in tiles:
        groups[(x // block_size, y // block_size)].append((zxy_to_tileid(z, x, y), x, y))
    return sorted(map(sorted, groups.values()))


def make_mosaic(files, output):
    """Describe the original COG pixels without unpacking a second copy of the DEM."""
    inputs = []
    for file in files:
        with rasterio.open(file) as tile:
            if tile.crs.to_epsg() != 4326 or tile.count != 1 or tile.dtypes[0] != "float32":
                raise ValueError(f"Unexpected DEM format: {file}")
            inputs.append((file, tile.bounds, tile.width, tile.height, tile.nodata))

    west = min(bounds.left for _, bounds, *_ in inputs)
    north = max(bounds.top for _, bounds, *_ in inputs)
    east = max(bounds.right for _, bounds, *_ in inputs)
    south = min(bounds.bottom for _, bounds, *_ in inputs)
    lon_step = min((bounds.right - bounds.left) / width for _, bounds, width, *_ in inputs)
    lat_step = min((bounds.top - bounds.bottom) / height for _, bounds, _, height, _ in inputs)
    vrt = Element("VRTDataset", {
        "rasterXSize": str(round((east - west) / lon_step)),
        "rasterYSize": str(round((north - south) / lat_step)),
    })
    SubElement(vrt, "SRS").text = "EPSG:4326"
    SubElement(vrt, "GeoTransform").text = f"{west}, {lon_step}, 0, {north}, 0, {-lat_step}"
    band = SubElement(vrt, "VRTRasterBand", {"dataType": "Float32", "band": "1"})
    SubElement(band, "NoDataValue").text = str(NODATA)
    for file, bounds, width, height, nodata in inputs:
        source = SubElement(band, "ComplexSource")
        SubElement(source, "SourceFilename", {"relativeToVRT": "0"}).text = file.resolve().as_posix()
        SubElement(source, "SourceBand").text = "1"
        SubElement(source, "SrcRect", {"xOff": "0", "yOff": "0", "xSize": str(width), "ySize": str(height)})
        SubElement(source, "DstRect", {
            "xOff": str(round((bounds.left - west) / lon_step, 7)),
            "yOff": str(round((north - bounds.top) / lat_step, 7)),
            "xSize": str(round((bounds.right - bounds.left) / lon_step, 7)),
            "ySize": str(round((bounds.top - bounds.bottom) / lat_step, 7)),
        })
        if nodata is not None:
            SubElement(source, "NODATA").text = str(nodata)
    temporary = output.with_suffix(".tmp")
    ElementTree(vrt).write(temporary, encoding="utf-8")
    temporary.replace(output)


def webp(image, **options):
    output = io.BytesIO()
    image.save(output, "WEBP", **options)
    return output.getvalue()


def relief(samples, ground_spacing):
    # A one-pixel halo matches gradients across tile boundaries. Light arrives
    # from the northwest at an altitude of 38°.
    center = samples[1:-1, 1:-1]
    valid = center != NODATA
    dz = []
    for a, b in ((samples[1:-1, :-2], samples[1:-1, 2:]), (samples[:-2, 1:-1], samples[2:, 1:-1])):
        dz.append((np.where(b != NODATA, b, center) - np.where(a != NODATA, a, center)) / (2 * ground_spacing))
    east, south = dz
    east[~valid] = 0
    south[~valid] = 0
    altitude = math.radians(38)
    flat = math.sin(altitude)
    light = math.cos(altitude) / math.sqrt(2)
    shade = (flat + light * (east + south)) / np.sqrt(1 + east**2 + south**2) - flat
    rgba = np.empty((*center.shape, 4), dtype=np.uint8)
    rgba[:, :, :3] = np.where((shade > 0)[..., None], (255, 252, 241), (61, 46, 36))
    alpha = np.where(shade > 0, shade * 470, -shade * 400)
    # Four-step alpha keeps the palette small. The maximum rounding error is
    # two levels out of 255, and lossless WebP retains the relief colors.
    rgba[:, :, 3] = np.where(valid, np.rint(np.clip(alpha, 0, 210) / 4) * 4, 0)
    return webp(Image.fromarray(rgba), lossless=True, method=1)


EMPTY_MVT = gzip.compress(mapbox_vector_tile.encode({"name": "contours", "features": []}), mtime=0)


def contours(samples, z, inset, step):
    valid = samples != NODATA
    if not valid.any():
        return EMPTY_MVT
    interval = INTERVALS[z]
    first = math.floor(samples[valid].min() / interval) * interval + interval
    last = math.floor(samples[valid].max() / interval) * interval
    if first > last:
        return EMPTY_MVT

    coordinates = np.arange(samples.shape[0]) * step + 0.5 - inset
    generator = contourpy.contour_generator(
        x=coordinates, y=coordinates, z=np.ma.array(samples, mask=~valid),
    )
    features = []
    index_interval = max(50, interval * 2)
    for elevation in range(first, last + 1, interval):
        lines = [line.tolist() for line in generator.lines(elevation) if len(line) >= 3]
        if lines:
            features.append({
                "geometry": {"type": "MultiLineString", "coordinates": lines},
                "properties": {"ele": elevation, "index": elevation % index_interval == 0},
            })
    data = mapbox_vector_tile.encode(
        {"name": "contours", "features": features},
        default_options={"quantize_bounds": (0, 0, TILE_SIZE, TILE_SIZE), "y_coord_down": True},
    )
    return gzip.compress(data, compresslevel=6, mtime=0)


def open_worker(mosaic):
    global DEM
    rasterio.env.set_gdal_config("GDAL_CACHEMAX", 64 * 1024 * 1024)
    DEM = rasterio.open(mosaic)


def render_block(task):
    z, tiles = task
    min_x = min(x for _, x, _ in tiles)
    min_y = min(y for _, _, y in tiles)
    max_x = max(x for _, x, _ in tiles)
    max_y = max(y for _, _, y in tiles)
    span = tile_span(z)
    spacing = span / TILE_SIZE
    inset = 8
    width = (max_x - min_x + 1) * TILE_SIZE + 2 * inset
    height = (max_y - min_y + 1) * TILE_SIZE + 2 * inset
    transform = from_origin(
        -ORIGIN + min_x * span - spacing * inset,
        ORIGIN - min_y * span + spacing * inset,
        spacing, spacing,
    )
    with WarpedVRT(
        DEM, crs="EPSG:3857", transform=transform, width=width, height=height,
        src_nodata=NODATA, nodata=NODATA, tolerance=1e-7,
        resampling=Resampling.average if z <= 11 else Resampling.bilinear,
    ) as vrt:
        samples = vrt.read(1, out_dtype="float32")

    result = []
    for tile_id, x, y in tiles:
        i = (y - min_y) * TILE_SIZE
        j = (x - min_x) * TILE_SIZE
        # Web Mercator distances grow with latitude. Convert the row's pixel
        # spacing to ground metres before computing slope.
        merc_y = ORIGIN - (y * TILE_SIZE + np.arange(TILE_SIZE) + 0.5) * spacing
        meters = (spacing / np.cosh(merc_y / RADIUS))[:, None]
        end = TILE_SIZE + inset
        shade_samples = samples[i + inset - 1:i + end + 1, j + inset - 1:j + end + 1]
        step = 4 if z <= 12 else 2
        contour_samples = samples[i:i + end + inset:step, j:j + end + inset:step]
        result.append((tile_id, relief(shade_samples, meters), contours(contour_samples, z, inset, step)))
    return result


def render_terrain(mosaic, bounds, sites, radius, workers, writers, max_zoom=14):
    counts = {}
    with ProcessPoolExecutor(max_workers=workers, initializer=open_worker, initargs=(mosaic,)) as pool:
        for z in range(6, max_zoom + 1):
            tiles = rectangle_tiles(bounds, z) if z < 14 else detail_tiles(sites, radius, z)
            blocks = tile_blocks(tiles, z)
            # Keep the process executor's result buffers bounded if an early block is slow.
            for offset in range(0, len(blocks), workers * 4):
                batch = ((z, block) for block in blocks[offset:offset + workers * 4])
                for result in pool.map(render_block, batch):
                    for tile_id, hillshade, contour in result:
                        writers[0].write_tile(tile_id, hillshade)
                        writers[1].write_tile(tile_id, contour)
            counts[z] = len(tiles)
            print(f"Terrain z{z}: {len(tiles):,} tiles per archive", flush=True)
    return counts
