"""Extract rendered EOX 2016 imagery using bounded, serial WMS requests."""

from time import sleep
from urllib.parse import urlencode

from PIL import Image

from terrain_sources import describe, download
from terrain_tiles import ORIGIN, TILE_SIZE, detail_tiles, rectangle_tiles, tile_blocks, tile_span, webp


EOX_WMS = "https://tiles.maps.eox.at/wms"
EOX_LAYER = "s2cloudless_3857"
MIN_OPAQUE_SHARE = 0.99
EOX_LICENSE = "https://creativecommons.org/licenses/by/4.0/"
EOX_CREDIT = (
    "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH "
    "(Contains modified Copernicus Sentinel data 2016 & 2017). "
    "Remiel clipped and encoded the regional extract as WebP."
)


def satellite_blocks(bounds, sites, radius):
    for z in range(6, 15):
        tiles = rectangle_tiles(bounds, z) if z <= 12 else detail_tiles(sites, radius, z)
        # WMS composites XYZ tiles server-side. Up to 16×16 reduces request count
        # substantially over one WMTS request per tile.
        for block in tile_blocks(tiles, z, 16):
            yield z, block


def validate_image(path, size):
    try:
        with Image.open(path) as image:
            image.load()
            if image.size == size:
                if image.format == "JPEG":
                    return
                # The WMS answers some JPEG requests with an RGBA PNG when the
                # mosaic has translucent pixels (a thin resampling seam). Accept
                # it only when practically every pixel is fully opaque.
                if image.format == "PNG" and opaque_share(image) >= MIN_OPAQUE_SHARE:
                    return
    except OSError:
        pass
    with path.open("rb") as file:
        raise OSError(f"Invalid WMS response in {path}: {file.read(240)!r}")


def opaque_share(image):
    if image.mode == "RGB":
        return 1.0
    alpha = image.convert("RGBA").getchannel("A")
    return alpha.histogram()[255] / (image.width * image.height)


def render_satellite(cache, bounds, sites, radius, writer, pins=None):
    cache.mkdir(parents=True, exist_ok=True)
    counts = {}
    inputs = {}
    for z, block in satellite_blocks(bounds, sites, radius):
        left = min(x for _, x, _ in block)
        top = min(y for _, _, y in block)
        right = max(x for _, x, _ in block) + 1
        bottom = max(y for _, _, y in block) + 1
        width = TILE_SIZE * (right - left)
        height = TILE_SIZE * (bottom - top)
        span = tile_span(z)
        bbox = (-ORIGIN + left * span, ORIGIN - bottom * span,
                -ORIGIN + right * span, ORIGIN - top * span)
        query = urlencode({
            "SERVICE": "WMS", "VERSION": "1.1.1", "REQUEST": "GetMap",
            "LAYERS": EOX_LAYER, "STYLES": "", "SRS": "EPSG:3857",
            "BBOX": ",".join(f"{value:.8f}" for value in bbox),
            "WIDTH": width, "HEIGHT": height, "FORMAT": "image/jpeg",
            "EXCEPTIONS": "application/vnd.ogc.se_xml",
        })
        key = f"{z}-{left}-{top}-{right}-{bottom}.jpg"
        path = cache / key
        if not path.is_file():
            # EOX asks public-endpoint users to spread out requests and cache
            # results. Only one request is active and its response is retained.
            sleep(2)
        expected = None if pins is None else pins[key]
        download(f"{EOX_WMS}?{query}", path, expected, lambda file: validate_image(file, (width, height)))
        with Image.open(path) as source:
            image = source.convert("RGB")
            for tile_id, x, y in block:
                px, py = (x - left) * TILE_SIZE, (y - top) * TILE_SIZE
                tile = image.crop((px, py, px + TILE_SIZE, py + TILE_SIZE))
                writer.write_tile(tile_id, webp(tile, quality=85, method=2))
        inputs[key] = describe(path)
        counts[z] = counts.get(z, 0) + len(block)
        print(f"Satellite z{z}: {counts[z]:,} tiles written", flush=True)
    if pins is not None and inputs != pins:
        raise ValueError("Pinned WMS blocks do not match the region")
    return counts, inputs
