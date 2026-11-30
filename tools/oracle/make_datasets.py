#!/usr/bin/env python3
"""Writes data/trips_{train,val}.jsonl, their gold labels and the synthetic graph.

Layout (data/trips_* is owned by QA):
  data/trips_train.jsonl, data/trips_val.jsonl     inputs only (contract format)
  data/trips_labels/<split>.labels.jsonl           gold: level, factor keys, segments
  data/trips_graphs/synthetic.geojson              graph of the synthetic trips

Region-graph trips (tools/oracle/make_region.py) are appended when their source files
exist; their labels carry "graph": "region".

    python tools/oracle/make_datasets.py [--check]   # --check: fail if files would change
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from make_synthetic import build  # noqa: E402
from oracle import FACTOR_CODES, Graph, assess  # noqa: E402

# Designed scenarios that go to validation (chosen so that every factor and level occurs
# there at least twice); of the mixed trips, every third one does.
VAL_DESIGNED = {
    "fuel-just-over", "fuel-exact-80", "fuel-station-off-route", "nocov-time-only",
    "nocov-single-offroad-red", "sor-exact-5mm", "sor-edge-override",
    "arrive-one-minute-before-sunset", "stop-pushes-after-sunset", "heat-water-exactly-5",
    "heat-one-segment-day2", "mismatch-two-edges", "long-second-day-only",
    "pilgrimage-day-trip", "wind-exactly-15", "mismatch-fwd", "four-wd-ok", "cliff-second-camp", "sacred-two-sites",
    "route-tie-ordinal", "missing-gust-day2",
}
ROOT = HERE.parents[1]
DATA = ROOT / "data"


def decimalised(value):
    return json.loads(json.dumps(value), parse_float=Decimal)


def mitigation_gold(trip, factors):
    """Competition measures from the catalogue; T-001 and the public contract
    permit omitted parameter. Counterfactual recommendations are a separate feature."""
    first_nodes = trip.get("days", [{}])[0].get("nodes", [])
    first_node = str(first_nodes[0]) if first_nodes else None
    with (DATA / "mitigations.csv").open(encoding="utf-8", newline="") as source:
        catalogue = list(csv.DictReader(source))
    codes = set()
    for factor in factors:
        for measure in catalogue:
            if measure["factor"] != factor["code"]:
                continue
            # The fuel interval ID is <start>-<end>. Its first interval starts
            # at the day's initial node; later intervals start at a refuel.
            departure = factor["segment"].startswith(f"{first_node}-")
            if measure["condition"] == "departure" and not departure:
                continue
            if measure["condition"] == "after_refuel" and departure:
                continue
            codes.add(measure["code"])
    return [{"code": code} for code in sorted(codes)]


def label(trip: dict, graph: Graph, graph_name: str, group: str) -> dict:
    result = assess(decimalised(trip), graph)
    return {
        "trip_id": trip["trip_id"], "graph": graph_name, "group": group,
        "synthetic": True, "label_source": "oracle (tools/oracle, from the ТЗ)",
        "risk": result["risk"],
        "factors": sorted(({"code": f["code"], "segment": f["segment"], "day": f["day"]}
                           for f in result["factors"]),
                          key=lambda f: (FACTOR_CODES.index(f["code"]), f["day"], f["segment"])),
        "segments": [{k: s[k] for k in ("id", "day", "distance_km", "drive_min")}
                     for s in result["segments"]],
        "mitigations": mitigation_gold(trip, result["factors"]),
        "missing_fields": result["missing_fields"],
    }


def dumps(rows) -> str:
    return "".join(json.dumps(r, ensure_ascii=False, separators=(", ", ": "), default=float) + "\n"
                   for r in rows)


def collect() -> dict[Path, str]:
    splits: dict[str, list] = {"train": [], "val": []}
    features: list[dict] = []
    seen = Counter()
    for trip, component, group in build():
        features.extend(component)
        graph = Graph.from_geojson(decimalised({"features": component}))
        # every third trip of each group goes to validation
        if group == "designed":
            split = "val" if trip["trip_id"].split("-", 2)[2] in VAL_DESIGNED else "train"
        else:
            split = "val" if seen[group] % 3 == 1 else "train"
            seen[group] += 1
        splits[split].append((trip, label(trip, graph, "synthetic", group)))
    files = {DATA / "trips_graphs" / "synthetic.geojson":
             json.dumps({"type": "FeatureCollection", "synthetic": True, "features": features},
                        ensure_ascii=False, separators=(",", ":")) + "\n"}
    from make_region import region_trips
    for split, trip, item in region_trips(label):
        splits[split].append((trip, item))

    # the combined graph must give the same labels as the per-trip components
    combined = Graph.from_geojson(json.loads(next(iter(files.values())), parse_float=Decimal))
    for split in splits.values():
        for trip, item in split:
            if item["graph"] == "synthetic":
                again = label(trip, combined, "synthetic", item["group"])
                assert again == item, (trip["trip_id"], "differs on the combined graph")

    for name, rows in splits.items():
        files[DATA / f"trips_{name}.jsonl"] = dumps(t for t, _ in rows)
        files[DATA / "trips_labels" / f"{name}.labels.jsonl"] = dumps(i for _, i in rows)
        levels = Counter(i["risk"] for _, i in rows)
        factors = Counter(f["code"] for _, i in rows for f in i["factors"])
        trips_with = Counter(c for _, i in rows for c in {f["code"] for f in i["factors"]})
        print(f"{name}: {len(rows)} trips, levels {dict(levels)}")
        print("  factor occurrences:", {c: factors[c] for c in FACTOR_CODES})
        print("  trips per factor:  ", {c: trips_with[c] for c in FACTOR_CODES})
        for level in ("red", "yellow", "green"):
            assert levels[level] >= 3, (name, level)
        for code in FACTOR_CODES:
            assert trips_with[code] >= 2, (name, code, "needs at least two trips")
    ids = [t["trip_id"] for rows in splits.values() for t, _ in rows]
    assert len(ids) == len(set(ids)) and len(ids) >= 50
    assert len(splits["val"]) >= 15
    return files


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    changed = []
    for path, text in collect().items():
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                changed.append(str(path.relative_to(ROOT)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8", newline="\n")
    if changed:
        print("would change:", *changed)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
