#!/usr/bin/env python3
"""Prints the raw facts of chosen trips (path edges, flags, trip inputs) next to the
oracle label, so a reviewer can redo the arithmetic by hand.

    python tools/oracle/review_dump.py MIX-02 SYN-06-fuel-two-days-second-interval
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FLAGS = {"offroad": "OFF", "requires_4wd": "4WD", "no_coverage": "NOCOV", "sor": "SOR",
         "open_terrain": "OPEN", "restricted": "RESTR"}


def rows(path: Path) -> dict:
    items = (json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip())
    return {r["trip_id"]: r for r in items}


def main() -> None:
    sys.path.insert(0, str(ROOT / "tools" / "oracle"))
    from oracle import Graph

    graph = Graph.load(ROOT / "data" / "trips_graphs" / "synthetic.geojson")
    trips, labels = {}, {}
    for split in ("train", "val"):
        trips.update(rows(ROOT / "data" / f"trips_{split}.jsonl"))
        labels.update(rows(ROOT / "data" / "trips_labels" / f"{split}.labels.jsonl"))
    for wanted in sys.argv[1:]:
        trip_id = next(i for i in trips if i.startswith(wanted))
        trip = dict(trips[trip_id])
        print(f"\n=== {trip_id}")
        days = trip.pop("days")
        print(" ".join(f"{k}={json.dumps(v)}" for k, v in trip.items() if k != "synthetic"))
        for day in days:
            windows = {w["node"]: w["sunset_at"][11:16] for w in day.get("night_windows", [])}
            print(f" day {day['day']} start {day['start_at'][11:16]} nodes {day['nodes']} "
                  f"stops {[(s['node'], s['duration_min']) for s in day['stops']]} sunset {windows}")
            for a, b in zip(day["nodes"], day["nodes"][1:]):
                for e in graph.lex_shortest(a, b):
                    marks = [short for name, short in FLAGS.items() if getattr(e, name)]
                    print(f"   {e.sid:10} {e.src:9}->{e.dst:9} {float(e.length):7} km "
                          f"{e.surface:8} {float(e.minutes):7.1f} min {' '.join(marks)}")
        label = labels[trip_id]
        print(" LABEL", label["risk"],
              [f"{f['code']}@{f['segment']}#{f['day']}" for f in label["factors"]])


if __name__ == "__main__":
    main()
