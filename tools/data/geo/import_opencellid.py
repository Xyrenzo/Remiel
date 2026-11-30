import argparse
import csv
import gzip
import json
import math
import os
from itertools import chain
from pathlib import Path
from tempfile import TemporaryDirectory

from shapely.geometry import Point, shape

from geo_common import file_info, layer_metadata, metric, polygonal, write_collection, write_json
from layers import area_features
from mobile_coverage import RADIO_RADII_M

ATTRIBUTION = "Data from OpenCelliD (https://opencellid.org/), CC BY-SA 4.0; filtered and buffered by Remiel."
LICENSE = "https://creativecommons.org/licenses/by-sa/4.0/"
DOWNLOAD_URL = "https://opencellid.org/downloads"
DOWNLOAD_ENDPOINT = "https://opencellid.org/ocid/downloads"
LAYER_NAME = "coverage_opencellid.geojson"
FIELDNAMES = "radio,mcc,net,area,cell,unit,lon,lat,range,samples,changeable,created,updated,averageSignal".split(",")
REQUIRED = {"radio", "mcc", "net", "area", "cell", "lon", "lat", "range", "samples"}
MCC_KAZAKHSTAN = 401


def resolve_export(path, cache):
    if path is not None:
        return path
    token = os.environ.get("OPENCELLID_TOKEN", "").strip()
    if not token:
        return None
    import requests

    cache.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=cache) as temporary:
        downloaded = Path(temporary) / "401.csv.gz"
        try:
            with requests.get(DOWNLOAD_ENDPOINT, params={
                "token": token, "type": "mcc", "file": downloaded.name,
            }, stream=True, timeout=(10, 60)) as response:
                if response.status_code != 200:
                    raise ValueError(f"OpenCelliD country download failed (HTTP {response.status_code})")
                with downloaded.open("wb") as target:
                    for chunk in response.iter_content(chunk_size=1 << 20):
                        target.write(chunk)
        except requests.RequestException:
            raise ValueError("OpenCelliD country download failed; use a local --cells export to retry") from None
        with downloaded.open("rb") as binary:
            if binary.read(2) != b"\x1f\x8b":
                raise ValueError("OpenCelliD returned no gzip export; check the token or use a local --cells export")
        sha256 = file_info(downloaded)["sha256"]
        cached = cache / f"401-{sha256}.csv.gz"
        downloaded.replace(cached)
    return cached


def open_export(path):
    with path.open("rb") as source:
        compressed = source.read(2) == b"\x1f\x8b"
    if compressed:
        return gzip.open(path, "rt", encoding="utf-8-sig", newline="")
    return path.open(encoding="utf-8-sig", newline="")


def csv_rows(file):
    rows = csv.reader(file)
    first = next(rows, [])
    if not first:
        raise ValueError("OpenCelliD export is empty")
    if REQUIRED.issubset(first):
        keys = first
    elif len(first) == len(FIELDNAMES) and first[1].isdigit():
        keys = FIELDNAMES
        rows = chain((first,), rows)
    else:
        raise ValueError("Unrecognized OpenCelliD CSV header or first data row")
    for row in rows:
        yield dict(zip(keys, row)) if len(row) == len(keys) else {}


def read_cells(path, boundary):
    rejected = {"malformed": 0, "outside_country": 0, "too_few_samples": 0, "missing_radius": 0,
                "outside_region": 0, "duplicate": 0}
    bounds = boundary.bounds
    # The regional bounding box spans 41–47° N. A 0.3° margin contains every
    # 15 km buffer centered close enough to intersect it.
    margin = 0.3
    cells = {}
    with open_export(path) as source:
        for row in csv_rows(source):
            try:
                radio = row["radio"].strip().upper()
                mcc, net, area, cell = (int(row[key]) for key in ("mcc", "net", "area", "cell"))
                sample_count = int(row["samples"])
                lon, lat = float(row["lon"]), float(row["lat"])
                estimate = float(row["range"] or 0)
                updated = int(row.get("updated") or 0)
                if not (radio.isalnum() and min(net, area, cell, sample_count, updated) >= 0
                        and -180 <= lon <= 180 and -90 <= lat <= 90 and math.isfinite(estimate)):
                    raise ValueError("invalid coordinates or cell metadata")
            except (KeyError, ValueError):
                rejected["malformed"] += 1
                continue
            if mcc != MCC_KAZAKHSTAN:
                rejected["outside_country"] += 1
                continue
            if sample_count < 2:
                rejected["too_few_samples"] += 1
                continue
            if not (bounds[0] - margin <= lon <= bounds[2] + margin and bounds[1] - margin <= lat <= bounds[3] + margin):
                rejected["outside_region"] += 1
                continue
            radius = round(min(15_000, max(1, estimate))) if estimate > 0 else RADIO_RADII_M.get(radio)
            if radius is None:
                rejected["missing_radius"] += 1
                continue
            key = f"{radio}_{mcc}_{net}_{area}_{cell}"
            cell_record = (sample_count, updated, estimate > 0, radius, lon, lat)
            if key in cells:
                rejected["duplicate"] += 1
            if key not in cells or cell_record > cells[key]:
                cells[key] = cell_record
    return cells, rejected


def cell_footprints(export, boundary):
    cells, rejected = read_cells(export, boundary)
    region = metric(boundary)
    rows = []
    for key, (samples, last_seen, has_range, radius, lon, lat) in sorted(cells.items()):
        buffer = metric(Point(lon, lat)).buffer(radius, quad_segs=16)
        area = polygonal(buffer.intersection(region))
        if area.is_empty:
            rejected["outside_region"] += 1
            continue
        method = "metric cell footprint; reported range capped at 15 km" if has_range else "metric cell footprint; radio default"
        radio, mcc, mnc, _, _ = key.split("_")
        rows.append((key, area, {
            **layer_metadata("OpenCelliD", method, "low", "inferred"),
            "model": "opencellid_buffer", "radius_m": radius, "samples": samples, "radio": radio,
            "mcc": int(mcc), "mnc": int(mnc), "last_seen_unix": last_seen or None,
        }))
    return rows, rejected


def model(export, boundary):
    rows, rejected = cell_footprints(export, boundary)
    return list(area_features(rows, projected=True)), rejected


def main():
    parser = argparse.ArgumentParser(description="Model coverage from an OpenCelliD CSV or OPENCELLID_TOKEN")
    parser.add_argument("--cells", type=Path, help="local CSV or CSV.GZ; takes precedence over OPENCELLID_TOKEN")
    parser.add_argument("--region", type=Path, required=True, help="region.geojson from build_geo.py")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    cells = resolve_export(args.cells, args.output / "inputs")
    if cells is None:
        parser.error("supply --cells or set OPENCELLID_TOKEN")
    boundary = shape(json.loads(args.region.read_text(encoding="utf-8"))["geometry"])
    features, rejected = model(cells, boundary)
    if not features:
        parser.error("No usable cells intersect the region; use the OSM model")
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="opencellid-stage-", dir=args.output) as temporary:
        staging = Path(temporary)
        output = staging / LAYER_NAME
        write_collection(output, features, ATTRIBUTION, LICENSE)
        report = staging / "coverage_opencellid.json"
        write_json(report, {
            "inputs": {"cells": {**file_info(cells), "url": DOWNLOAD_URL},
                       "region.geojson": file_info(args.region)},
            "outputs": {output.name: file_info(output)},
            "attribution": ATTRIBUTION, "license": LICENSE,
            "buffer_count": len(features), "skipped": rejected,
        })
        output.replace(args.output / output.name)
        report.replace(args.output / report.name)
    print(f"Built {len(features)} inferred OpenCelliD coverage buffers")


if __name__ == "__main__":
    main()
