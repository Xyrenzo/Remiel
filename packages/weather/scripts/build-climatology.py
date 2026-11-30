"""Build the Mangystau monthly climatology from Open-Meteo ERA5 daily data."""

import argparse
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
import math
from pathlib import Path
from statistics import fmean
import subprocess
from time import sleep, time
from urllib.parse import urlencode


ROOT = Path(__file__).resolve().parents[3]
ENDPOINT = "https://archive-api.open-meteo.com/v1/archive"
LATITUDES = [41, 44, 47]
LONGITUDES = [49.5, 52, 54.5, 57]
START = date(1991, 1, 1)
END = date(2020, 12, 31)
HISTORY_START = START - timedelta(days=2)
FIELDS = {
    "temperature_2m_min": "°C",
    "temperature_2m_max": "°C",
    "wind_gusts_10m_max": "m/s",
    "precipitation_sum": "mm",
}
QUERY = {
    "start_date": HISTORY_START.isoformat(),
    "end_date": END.isoformat(),
    "daily": ",".join(FIELDS),
    "timezone": "Etc/GMT-5",
    "temperature_unit": "celsius",
    "wind_speed_unit": "ms",
    "precipitation_unit": "mm",
    "models": "era5",
    "cell_selection": "land",
}
EXPECTED_DATES = [
    (HISTORY_START + timedelta(days=offset)).isoformat()
    for offset in range((END - HISTORY_START).days + 1)
]


def percentile90(values):
    return sorted(values)[math.ceil(len(values) * 0.9) - 1]


def monthly_normals(payload):
    daily = payload["daily"]
    if daily["time"] != EXPECTED_DATES or payload["utc_offset_seconds"] != 18_000:
        raise ValueError("Unexpected dates or local time offset")
    for name, unit in FIELDS.items():
        if payload["daily_units"][name] != unit or len(daily[name]) != len(EXPECTED_DATES):
            raise ValueError(f"Unexpected units or length for {name}")
        if not all(isinstance(value, (float, int)) and math.isfinite(value) for value in daily[name]):
            raise ValueError(f"Missing or invalid archive value for {name}")
    t_min, t_max, gust, rain = (daily[name] for name in FIELDS)
    months = []
    for month in range(1, 13):
        days = [i for i, day in enumerate(EXPECTED_DATES[2:], 2) if int(day[5:7]) == month]
        months.append({
            "mean_daily_min_c": round(fmean(t_min[i] for i in days), 2),
            "mean_daily_max_c": round(fmean(t_max[i] for i in days), 2),
            "gust_daily_max_p90_m_s": round(percentile90([gust[i] for i in days]), 2),
            "wet_days_per_month": round(sum(rain[i] >= 1 for i in days) / (END.year - START.year + 1), 2),
            "rain_72h_p90_mm": round(percentile90([math.fsum(rain[i - 2:i + 1]) for i in days]), 2),
        })
    return months


def download(url, next_request_at):
    for _ in range(3):
        sleep(max(0, next_request_at - time()))
        stream = subprocess.check_output([
            "curl", "--silent", "--show-error", "--max-time", "90", "--include", url,
        ])
        header, raw = stream.split(b"\r\n\r\n", 1)
        status_line, *fields = header.decode("ascii").split("\r\n")
        headers = dict(field.lower().split(": ", 1) for field in fields)
        status = int(status_line.split()[1])
        reset_at = int(headers.get("x-ratelimit-reset", 0)) + 1
        if status == 200:
            cost = float(headers.get("x-ratelimit-cost", 0))
            remaining = float(headers.get("x-ratelimit-remaining", cost))
            return raw, reset_at if remaining < cost else 0
        if status != 429 or not time() < reset_at <= time() + 120:
            raise RuntimeError(f"{status_line}: {raw[:400]!r}")
        next_request_at = reset_at
    raise RuntimeError("ERA5 archive still rate-limited after two reset windows")


def load_point(cache, longitude, latitude, next_request_at):
    path = cache / f"era5-{latitude}-{longitude}.json"
    cached = path.exists()
    if cached:
        raw = path.read_bytes()
    else:
        url = f"{ENDPOINT}?{urlencode(dict(latitude=latitude, longitude=longitude) | QUERY)}"
        raw, next_request_at = download(url, next_request_at)
    payload = json.loads(raw)
    result = {
        "coordinates": {"longitude": longitude, "latitude": latitude},
        "modelCoordinates": {"longitude": payload["longitude"], "latitude": payload["latitude"]},
        "months": monthly_normals(payload),
    }
    if not cached:
        path.write_bytes(raw)
    print(f"{latitude}, {longitude} -> {result['modelCoordinates']}", flush=True)
    return result, {"coordinates": [longitude, latitude], "sha256": sha256(raw).hexdigest()}, next_request_at


def write_json(path, content):
    path.write_bytes((json.dumps(content, ensure_ascii=False, separators=(",", ":")) + "\n").encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive_cache", type=Path, help="Directory for the raw per-point ERA5 responses")
    args = parser.parse_args()
    args.archive_cache.mkdir(parents=True, exist_ok=True)
    points = []
    inputs = []
    next_request_at = 0
    for latitude in LATITUDES:
        for longitude in LONGITUDES:
            point, source, next_request_at = load_point(args.archive_cache, longitude, latitude, next_request_at)
            points.append(point)
            inputs.append(source)

    dataset = "packages/weather/data/mangystau-era5-1991-2020.json"
    write_json(ROOT / dataset, {
        "kind": "climatology",
        "version": 1,
        "source": "Open-Meteo / Copernicus ERA5",
        "period": {"startYear": START.year, "endYear": END.year},
        "latitudes": LATITUDES,
        "longitudes": LONGITUDES,
        "points": points,
    })
    manifest = {
        "dataset": dataset,
        "sha256": sha256((ROOT / dataset).read_bytes()).hexdigest(),
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "archive": {
            "name": "Open-Meteo Historical Weather API — Copernicus ERA5",
            "endpoint": ENDPOINT,
            "query": QUERY,
            "inputs": inputs,
            "license": "CC BY 4.0",
            "license_url": "https://creativecommons.org/licenses/by/4.0/",
            "provider_attribution": "https://open-meteo.com/en/licence",
            "upstream_dataset": "https://doi.org/10.24381/cds.adbb2d47",
            "upstream_attribution": "Contains modified Copernicus Climate Change Service information (1991–2020).",
        },
        "forecast": {
            "endpoint": "https://api.open-meteo.com/v1/forecast",
            "model": "ecmwf_ifs025",
            "license": "CC BY 4.0",
            "terms": "https://open-meteo.com/en/terms",
            "free_endpoint_use": "non-commercial",
            "provider_attribution": "Weather data by Open-Meteo.com",
            "attribution_url": "https://open-meteo.com/",
        },
        "method": (
            "1991–2020 inclusive. Daily values at fixed UTC+05:00. Climatological means of daily "
            "temperature minima and maxima, nearest-rank empirical p90 of daily maximum gusts and "
            "three consecutive daily precipitation totals grouped by the ending day, and mean monthly "
            "count of days with at least 1 mm precipitation. Archive includes two days of spin-up. "
            "Monthly values rounded to two decimals."
        ),
    }
    (ROOT / "data/manifests/weather.json").write_bytes(
        (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    )


if __name__ == "__main__":
    main()
