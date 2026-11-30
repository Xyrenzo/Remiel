"""Optional terrain-shadow estimate for OSM masts with a georeferenced ground point."""
from collections import defaultdict
from contextlib import ExitStack
from math import cos, floor, isfinite, sin, tau

from shapely.geometry import Polygon

from geo_common import TO_WGS84, file_info

DEM_BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
DEM_LICENSE = (
    "https://dataspace.copernicus.eu/explore-data/data-collections/"
    "copernicus-contributing-missions/collections-description/COP-DEM"
)
DEM_CREDIT = (
    "Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space "
    "GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved"
)
RAYS = 48
STEP_M = 250
RECEIVER_HEIGHT_M = 1.5
DEFAULT_MAST_HEIGHT_M = 30.0
EFFECTIVE_EARTH_RADIUS_M = 6_371_000 * 4 / 3


def shadow_distance(distances, elevations, antenna_elevation):
    horizon = float("-inf")
    reach = 0
    for distance, elevation in zip(distances, elevations):
        adjusted = elevation - distance ** 2 / (2 * EFFECTIVE_EARTH_RADIUS_M)
        receiver_slope = (adjusted + RECEIVER_HEIGHT_M - antenna_elevation) / distance
        if receiver_slope < horizon:
            break
        horizon = max(horizon, (adjusted - antenna_elevation) / distance)
        reach = distance
    return reach


class TerrainShadow:
    def __init__(self, folder):
        if not folder.is_dir():
            raise ValueError(f"Copernicus GLO-30 tile directory does not exist: {folder}")
        import rasterio  # Only terrain-enabled builds require this dependency.

        self.folder = folder
        self.rasterio = rasterio
        self.stack = ExitStack()
        self.tiles = {}

    def __enter__(self):
        return self

    def __exit__(self, *error):
        return self.stack.__exit__(*error)

    def sample(self, points):
        samples = [None] * len(points)
        groups = defaultdict(list)
        for index, (lon, lat) in enumerate(points):
            # The input area is in the north-east quadrant.
            tile = f"Copernicus_DSM_COG_10_N{floor(lat):02d}_00_E{floor(lon):03d}_00_DEM"
            groups[tile].append((index, (lon, lat)))
        for tile, group in groups.items():
            if tile not in self.tiles:
                path = self.folder / f"{tile}.tif"
                raster = self.stack.enter_context(self.rasterio.open(path)) if path.is_file() else None
                if raster is not None and raster.crs.to_epsg() != 4326:
                    raise ValueError(f"Expected WGS84 Copernicus GLO-30 tile: {path.name}")
                self.tiles[tile] = raster
            raster = self.tiles[tile]
            if raster is None:
                continue
            for (index, _), value in zip(group, raster.sample([coords for _, coords in group], masked=True)):
                elevation = value[0]
                if not value.mask.any() and isfinite(elevation):
                    samples[index] = float(elevation)
        return samples

    def footprint(self, center, radius, osm_height):
        try:
            height = float((osm_height or "").removesuffix(" m"))
        except ValueError:
            height = DEFAULT_MAST_HEIGHT_M
        if not 5 <= height <= 150:
            height = DEFAULT_MAST_HEIGHT_M
        bearings = [(cos(angle * tau / RAYS), sin(angle * tau / RAYS)) for angle in range(RAYS)]
        distances = list(range(STEP_M, radius, STEP_M)) + [radius]
        points = [(center.x, center.y)]
        points.extend((center.x + dx * distance, center.y + dy * distance)
                      for dx, dy in bearings for distance in distances)
        elevations = self.sample(list(zip(*TO_WGS84.transform(*zip(*points)))))
        if any(value is None for value in elevations):
            return None
        antenna = elevations[0] + height
        point_count = len(distances)
        outline = []
        for ray, (dx, dy) in enumerate(bearings):
            start = 1 + ray * point_count
            reach = shadow_distance(distances, elevations[start:start + point_count], antenna)
            outline.append((center.x + dx * reach, center.y + dy * reach))
        return Polygon(outline), height

    def provenance(self):
        return {
            "source": DEM_BUCKET, "license": DEM_LICENSE, "attribution": DEM_CREDIT,
            "tiles": {f"{tile}.tif": file_info(self.folder / f"{tile}.tif")
                      for tile, raster in sorted(self.tiles.items()) if raster is not None},
            "missing_tiles": [f"{tile}.tif" for tile, raster in sorted(self.tiles.items()) if raster is None],
            "rasterio": self.rasterio.__version__, "gdal": self.rasterio.__gdal_version__,
        }
