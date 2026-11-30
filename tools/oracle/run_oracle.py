#!/usr/bin/env python3
"""python tools/oracle/run_oracle.py --trips trips.jsonl --graph roads.geojson --out out.jsonl"""
from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from oracle import Graph, assess  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--trips", required=True)
    parser.add_argument("--graph", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    graph = Graph.load(args.graph)
    with open(args.trips, encoding="utf-8") as src, \
            open(args.out, "w", encoding="utf-8", newline="\n") as dst:
        for line in src:
            if not line.strip():
                continue
            trip = json.loads(line, parse_float=Decimal)
            dst.write(json.dumps(assess(trip, graph), ensure_ascii=False, default=float) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
