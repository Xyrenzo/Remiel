#!/usr/bin/env python3
"""python -m unittest discover -s tools/oracle -p "test_*.py"

1. The oracle must satisfy every hand-derived assess fixture in tests/acceptance/fixtures.
2. Its router must equal brute force over all simple paths on random small graphs.
3. Its NOAA sun times are sanity-checked against astronomy that needs no external data.
"""
from __future__ import annotations

import json
import random
import sys
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from oracle import Graph, assess  # noqa: E402
from oracle.sun import sun_times  # noqa: E402

FIXTURES = HERE.parents[1] / "tests" / "acceptance" / "fixtures"


def read_jsonl(path: Path):
    return [json.loads(line, parse_float=Decimal)
            for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


class Fixtures(unittest.TestCase):
    def test_assess_fixtures(self):
        checked = 0
        for case in sorted(FIXTURES.iterdir()):
            expected = json.loads((case / "expected.json").read_text(encoding="utf-8"))
            if expected["command"] != "assess":
                continue
            graph = Graph.load(case / "graph.geojson")
            outputs = {t["trip_id"]: assess(t, graph) for t in read_jsonl(case / "trips.jsonl")}
            self.assertEqual(len(outputs), len(expected["expect"]), case.name)
            for want in expected["expect"]:
                with self.subTest(case=case.name, trip=want["trip_id"]):
                    got = outputs[want["trip_id"]]
                    self.assertEqual(got["risk"], want["risk"], got)
                    keys = {(f["code"], f["segment"], f["day"]) for f in got["factors"]}
                    if "factors" in want:
                        self.assertEqual(keys, {tuple(k) for k in want["factors"]}, got)
                    for key in want.get("factors_include", []):
                        self.assertIn(tuple(key), keys)
                    if want.get("missing_fields") == []:
                        self.assertEqual(got["missing_fields"], [])
                    for token in want.get("missing_fields_include", []):
                        self.assertTrue(any(alt in field for field in got["missing_fields"]
                                            for alt in token.split("|")),
                                        (token, got["missing_fields"]))
                    for segment in want.get("segments", []):
                        match = next(s for s in got["segments"] if s["id"] == segment["id"])
                        self.assertEqual((match["distance_km"], match["drive_min"]),
                                         (segment["distance_km"], segment["drive_min"]))
                    for item in want.get("evidence", []):
                        factor = next(f for f in got["factors"]
                                      if (f["code"], f["segment"], f["day"])
                                      == (item["code"], item["location"], item["day"]))
                        for name, value in item["values"].items():
                            self.assertEqual(factor["evidence"][name], value)
                    checked += 1
        self.assertGreater(checked, 60)


class Router(unittest.TestCase):
    def test_against_brute_force(self):
        rng = random.Random(20261129)
        ties = compared = 0
        for _ in range(20000):
            names = [str(i) for i in range(rng.randint(2, 7))]
            ids = rng.sample(range(1, 60), rng.randint(1, 14))
            features = []
            for eid in ids:
                a, b = rng.choice(names), rng.choice(names)
                length = Decimal(rng.choice(["0", "0.1", "0.2", "0.3", "1", "2", "3"]))
                features.append({"properties": {"id": f"e{eid}", "from": a, "to": b,
                                                "length_km": length, "surface": "asphalt"}})
            graph = Graph.from_geojson({"features": features})
            s, t = rng.choice(names), rng.choice(names)
            if s == t:
                continue
            fast, slow = graph.lex_shortest(s, t), graph.brute_force(s, t)
            self.assertEqual(None if fast is None else [e.sid for e in fast],
                             None if slow is None else [e.sid for e in slow])
            compared += 1
            ties += fast is not None
        self.assertGreater(compared, 10000)

    def test_numeric_ids_sort_numerically(self):
        def graph(ids):
            rows = [(ids[0], "A", "B"), (ids[1], "A", "B")]
            return Graph.from_geojson({"features": [
                {"properties": {"id": i, "from": a, "to": b, "length_km": 1, "surface": "dirt"}}
                for i, a, b in rows]})

        self.assertEqual(graph([10, 2]).lex_shortest("A", "B")[0].sid, "2")
        self.assertEqual(graph(["10", "2"]).lex_shortest("A", "B")[0].sid, "10")


class Sun(unittest.TestCase):
    def test_equinox_and_aktau_winter(self):
        # March equinox: day length is a little over 12 h at any mid latitude.
        rise, sset = sun_times(date(2026, 3, 20), 43.65, 51.17)
        self.assertAlmostEqual((sset - rise).total_seconds() / 3600, 12.14, delta=0.06)
        # Aktau, 28 Nov: ~9.3 h of daylight, solar noon ~13:23 local (UTC+5).
        rise, sset = sun_times(date(2026, 11, 28), 43.65, 51.17)
        self.assertAlmostEqual((sset - rise).total_seconds() / 3600, 9.35, delta=0.15)
        noon = rise + (sset - rise) / 2
        self.assertAlmostEqual(noon.hour * 60 + noon.minute, 13 * 60 + 23, delta=3)
        print(f"\nAktau 2026-11-28 sunrise {rise:%H:%M:%S} sunset {sset:%H:%M:%S} (UTC+5)")


if __name__ == "__main__":
    unittest.main()


class NightRule(unittest.TestCase):
    """A node without coordinates or night windows takes a regional stand-in sunset (core model/night.ts),
    and a trip that ends at a point marked only as a sight is not checked for after_sunset."""

    def setUp(self):
        import tempfile
        features = [{"type": "Feature", "geometry": None, "properties": {
            "id": e, "from": a, "to": b, "length_km": km, "surface": "asphalt", "offroad": False,
            "requires_4wd": False, "no_coverage": False, "sor": False, "open_terrain": False, "restricted": False}}
            for e, a, b, km in (("AB", "A", "B", 60), ("BC", "B", "C", 30))]
        handle = tempfile.NamedTemporaryFile("w", suffix=".geojson", delete=False, encoding="utf-8")
        json.dump({"type": "FeatureCollection", "features": features}, handle)
        handle.close()
        self.graph = Graph.load(Path(handle.name))
        self.base = {"vehicle": {"drive": "4WD", "full_range_km": 1000, "fuel_fraction": 1}, "vehicles": 2,
                     "people": 2, "water_l": 30, "weather": {"temp_c": 18, "gust_m_s": 3, "rain_72h_mm": 0}}

    def trip(self, start, **day):
        return {"trip_id": "T", "days": [{"day": 1, "nodes": ["A", "C"], "start_at": start, "stops": [], **day}], **self.base}

    def test_regional_sunset_instead_of_missing_data(self):
        self.assertEqual(assess(self.trip("2026-11-28T09:00:00+05:00"), self.graph)["risk"], "green")
        night = assess(self.trip("2026-11-28T22:30:00+05:00"), self.graph)
        self.assertEqual(night["risk"], "yellow")
        self.assertEqual([f["code"] for f in night["factors"]], ["after_sunset"])

    def test_trip_ending_at_a_sight_is_not_checked(self):
        sight = self.trip("2026-11-28T22:30:00+05:00", points=[{"node": "C", "type": "sight"}])
        self.assertEqual(assess(sight, self.graph)["risk"], "green")
