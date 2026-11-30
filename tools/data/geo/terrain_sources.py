"""Pinned sources and resumable downloads for the offline Mangystau basemap."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
import json
import math
import os
from pathlib import Path
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[3]
DEM_BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
DEM_LICENSE = (
    "https://dataspace.copernicus.eu/explore-data/data-collections/"
    "copernicus-contributing-missions/collections-description/COP-DEM"
)
DEM_CREDIT = (
    "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus "
    "Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European "
    "Union and ESA; all rights reserved"
)
DETAIL_KM = 6
KB_CENTERS = (
    "beket-ata", "bozzhyra", "bozzhyra-viewpoint", "tuzbair", "tuzbair-viewpoint",
    "shopan-ata", "karagiye", "sherkala", "torysh", "kapamsay-viewpoint",
)


def region_bounds():
    region = json.loads((ROOT / "data/geo/region.geojson").read_text(encoding="utf-8"))
    points = region["geometry"]["coordinates"][0]
    lons, lats = zip(*points)
    return min(lons), min(lats), max(lons), max(lats)


def detail_sites():
    with (ROOT / "data/kb/places.jsonl").open(encoding="utf-8") as source:
        places = {place["id"]: place for place in map(json.loads, source)}
    sites = {}
    for key in KB_CENTERS:
        place = places[key]
        osm = next(item for item in place["sources"] if item["kind"] == "osm")
        sites[key] = {"coordinates": place["coordinates"], "source": osm["url"]}
    sites["airakty"] = {
        "coordinates": [52.08893, 44.24225],
        "source": "https://kazakhstan.travel/en/attractions/303",
    }
    return sites


def describe(file):
    with file.open("rb") as stream:
        return {"bytes": file.stat().st_size, "sha256": file_digest(stream, "sha256").hexdigest()}


def download(url, path, expected=None, validate=None):
    if path.is_file():
        if expected is not None and describe(path) != expected:
            raise ValueError(f"Cached file checksum mismatch: {path}")
        if validate is not None:
            validate(path)
        return path

    temporary = path.with_name(f"{path.name}.{os.getpid()}.part")
    request = Request(url, headers={"User-Agent": "Remiel offline Mangystau basemap build"})
    for attempt in range(4):
        try:
            with urlopen(request, timeout=45) as response, temporary.open("wb") as stream:
                while chunk := response.read(1024 * 1024):
                    stream.write(chunk)
                size = response.headers.get("Content-Length")
                if size is not None and int(size) != stream.tell():
                    raise IOError(f"Incomplete HTTP download: {url}")
            if expected is not None and describe(temporary) != expected:
                raise ValueError(f"Downloaded file checksum mismatch: {url}")
            if validate is not None:
                validate(temporary)
            temporary.replace(path)
            return path
        except HTTPError as error:
            if error.code not in {408, 429, 500, 502, 503, 504} or attempt == 3:
                raise
        except (URLError, OSError):
            if attempt == 3:
                raise
        sleep(2 ** attempt)


def acquire_dem(cache, bounds, workers, pins=None):
    cache.mkdir(parents=True, exist_ok=True)
    west, south, east, north = bounds
    # An extra 0.12° covers the z14 neighborhoods, including Kapamsay near the coast.
    padding = 0.12
    ids = [
        f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM"
        for lat in range(math.floor(south - padding), math.ceil(north + padding))
        for lon in range(math.floor(west - padding), math.ceil(east + padding))
    ]
    if pins is None:
        index = download(f"{DEM_BUCKET}/tileList.txt", cache / "tileList.txt")
        available = set(index.read_text(encoding="utf-8").splitlines())
        keys = [key for key in ids if key in available]
    else:
        keys = [key for key in ids if key in pins]
        if set(keys) != set(pins):
            raise ValueError("Pinned DEM tiles do not match the region")
    missing = [key for key in ids if key not in keys]

    def fetch(key):
        url = f"{DEM_BUCKET}/{key}/{key}.tif"
        path = download(url, cache / f"{key}.tif", None if pins is None else pins[key])
        return key, path

    with ThreadPoolExecutor(max_workers=workers) as executor:
        files = dict(executor.map(fetch, keys))
    print(f"DEM: {len(files)} COGs, {len(missing)} cells absent in public catalog", flush=True)
    return files, missing


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("cache", type=Path)
    options = cli.parse_args()
    acquire_dem(options.cache, region_bounds(), 4)
