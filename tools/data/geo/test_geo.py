import gzip
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from shapely.geometry import LineString, Point, box

from compact import ProvenanceProfiles, compact_features, expand_provenance
from coverage_terrain import shadow_distance
from geo_common import evidence, metric
from import_opencellid import model, resolve_export
from layers import sor_method
from mobile_coverage import CoverageIndex, tower_evidence, tower_footprints
from reported_coverage import DATASET, ReportedPlaces, load_reports
from roads import (
    NetworkStats, Road, blocks_motor_vehicles, road_access, road_direction,
    road_features, surface_class, vehicle_attributes,
)


class RoadsTest(unittest.TestCase):
    def test_service_and_contingent_access(self):
        for access in ("private", "no", "destination", "customers", "delivery", "permit"):
            with self.subTest(access=access):
                self.assertIsNotNone(road_access({"highway": "service", "access": access})[0])
        self.assertIsNotNone(road_access({"highway": "service", "access": "private", "motorcar": "yes"})[0])
        self.assertIsNotNone(road_access({"highway": "service", "service": "parking_aisle"})[0])
        self.assertIsNotNone(road_access({"highway": "service", "access:conditional": "no @ (Su)"})[0])
        self.assertIsNone(road_access({"highway": "service", "service": "driveway", "motor_vehicle": "yes"})[0])

    def test_direction(self):
        self.assertEqual(road_direction({"highway": "track", "oneway": "-1"})["value"], "reverse")
        self.assertEqual(road_direction({"highway": "motorway"})["value"], "forward")
        self.assertEqual(road_direction({"highway": "track", "motor_vehicle:forward": "no"})["value"], "reverse")
        self.assertIsNone(road_direction({"highway": "track", "oneway": "reversible"}))
        self.assertTrue(blocks_motor_vehicles({"barrier": "gate"}))
        self.assertFalse(blocks_motor_vehicles({"barrier": "gate", "motorcar": "yes"}))

    def test_surface_and_vehicle_evidence(self):
        four_wd, clearance = vehicle_attributes({"tracktype": "grade4"})
        self.assertIsNone(four_wd["value"])
        self.assertEqual(four_wd["status"], "unknown")
        self.assertIs(clearance["value"], True)
        self.assertEqual(clearance["status"], "inferred")
        self.assertIs(vehicle_attributes({"4wd_only": "no"})[0]["value"], False)
        self.assertEqual(surface_class({"highway": "track", "surface": "asphalt"})[1]["status"], "observed")
        self.assertEqual(surface_class({"highway": "track", "surface": "sand"})[1]["status"], "inferred")
        self.assertIsNone(surface_class({"highway": "track", "surface": "unknown"})[1]["value"])

    def test_topology_boundary_gates_and_reverse_geometry(self):
        region = box(1, 0, 4, 3)
        tags = {"highway": "track", "oneway": "-1", "tracktype": "grade4"}
        access = evidence("public", "test", "test", "low")
        roads = [
            Road(12, [(1, (0.0, 1.0)), (2, (2.0, 1.0)), (3, (3.0, 1.0))],
                 tags, road_direction(tags), access),
            Road(13, [(4, (2.0, 2.0)), (2, (2.0, 1.0))],
                 tags, road_direction(tags), access),
        ]
        stats = NetworkStats()
        features = list(road_features(roads, {"2"}, region, lambda _: ({"restricted": False}, {}), stats, {}))
        self.assertEqual([f["id"] for f in features], ["12_0_r", "12_1_r", "13_0_r"])
        self.assertEqual(features[0]["geometry"]["coordinates"], [(2.0, 1.0), (1.0, 1.0)])
        self.assertTrue(features[0]["properties"]["to"].startswith("b1_2_"))
        self.assertNotEqual(features[0]["properties"]["from"], features[1]["properties"]["to"])
        self.assertEqual(stats.report()["weak_components"], 3)
        self.assertTrue(all(region.covers(LineString(f["geometry"]["coordinates"])) for f in features))

    def test_compact_form_restores_full_provenance(self):
        tags = {"highway": "track", "surface": "sand"}
        access = evidence("public", "test", "test", "low")
        points = [(1, (53.0, 44.0)), (5, (53.001, 44.0000001)), (2, (53.002, 44.0))]
        fields = {"sor_ids": [], "permit_required": None, "cliff_distance_m": 12.4, "restricted": False}
        notes = {"sor": evidence(None, "test", "m"), "cliff_distance_m": evidence(12.4, "test", "m", "low")}
        road = Road(7, points, tags, road_direction(tags), access)
        full = list(road_features([road], set(), box(52, 43, 54, 45), lambda _: (fields, notes), NetworkStats(), {}))
        profiles = ProvenanceProfiles()
        small = list(compact_features(full, profiles))
        self.assertEqual(len(profiles.profiles), 1)
        self.assertEqual(small[0]["geometry"]["coordinates"], [(53.0, 44.0), (53.002, 44.0)])
        self.assertEqual(small[1]["geometry"]["coordinates"], [(53.002, 44.0), (53.0, 44.0)])
        for before, after in zip(full, small):
            restored = expand_provenance(after["properties"], profiles.profiles)
            expected = dict(before["properties"]["provenance"])
            expected["cliff_distance_m"] = {**expected["cliff_distance_m"], "value": 12}
            self.assertEqual(restored, expected)
            self.assertNotIn("sor_ids", after["properties"])

    def test_sor_candidates_exclude_caspian_and_generic_marsh(self):
        self.assertIsNone(sor_method("r3987743", {"natural": "water", "salt": "yes", "water": "lake"}))
        self.assertIsNone(sor_method("r1", {"natural": "wetland", "wetland": "marsh"}))
        self.assertIsNotNone(sor_method("r5965693", {"natural": "water", "salt": "yes", "water": "lake"}))


class OpenCelliDTest(unittest.TestCase):
    def test_csv_and_gzip_without_a_token(self):
        header = "radio,mcc,net,area,cell,unit,lon,lat,range,samples,changeable,created,updated,averageSignal"
        rows = [
            "LTE,401,1,1,1,0,53.2,44.0,1000,4,1,0,10,0",
            "LTE,401,1,1,1,0,53.3,44.1,30000,6,1,0,20,0",
            "LTE,401,1,1,2,0,53.4,44.2,0,2,1,0,20,0",
            "GSM,401,1,1,3,0,53.5,44.3,,3,1,0,20,0",
            "CDMA,401,1,1,4,0,53.5,44.3,0,3,1,0,20,0",
            "LTE,401,1,1,5,0,53.2,44.0,1000,1,1,0,20,0",
            "GSM,434,1,1,6,0,53.5,44.3,3000,3,1,0,20,0",
            "GSM,401,1,1,7,0,56.0,44.3,3000,3,1,0,20,0",
            "GSM,401,1,1,8,0,53.3,44.3,1000,3,1,0,20,0",
            "UMTS,401,1,1,9,0,53.3,44.3,,3,1,0,20,0",
            "malformed",
        ]
        region = box(53, 43.5, 54, 44.8)
        with tempfile.TemporaryDirectory() as temp:
            csv = Path(temp) / "cells.csv"
            gz = Path(temp) / "cells.csv.gz"
            csv.write_text("\n".join([header, *rows]), encoding="utf-8")
            with gzip.open(gz, "wt", encoding="utf-8") as out:
                out.write("\n".join(reversed(rows[:-1])) + "\nmalformed")
            features, skipped = model(csv, region)
            self.assertEqual((features, skipped), model(gz, region))
        radii = {f["id"]: f["properties"]["radius_m"] for f in features}
        self.assertEqual(radii, {"GSM_401_1_1_3": 15_000, "GSM_401_1_1_8": 1_000,
                                "LTE_401_1_1_1": 15_000, "LTE_401_1_1_2": 8_000,
                                "UMTS_401_1_1_9": 10_000})
        self.assertEqual(set(skipped.values()), {1})
        self.assertEqual({f["properties"]["status"] for f in features}, {"inferred"})

    def test_export_precedence_and_redacted_failure(self):
        with tempfile.TemporaryDirectory() as folder:
            cache = Path(folder)
            with patch.dict("os.environ", {}, clear=True):
                self.assertIsNone(resolve_export(None, cache))
            with patch.dict("os.environ", {"OPENCELLID_TOKEN": "test-only"}):
                with patch("requests.get") as get:
                    self.assertEqual(resolve_export(Path("local.csv"), cache), Path("local.csv"))
                    get.assert_not_called()
                    response = get.return_value.__enter__.return_value
                    response.status_code = 200
                    payload = gzip.compress(b"radio,mcc,net\n")
                    response.iter_content.return_value = [payload]
                    self.assertEqual(resolve_export(None, cache).read_bytes(), payload)
                    self.assertEqual(get.call_args.kwargs["params"]["file"], "401.csv.gz")
                    response.status_code = 401
                    with self.assertRaisesRegex(ValueError, "^OpenCelliD country download failed \\(HTTP 401\\)$"):
                        resolve_export(None, cache)


class CoverageTest(unittest.TestCase):
    def test_tower_evidence_and_radio_radii(self):
        tags = {"man_made": "mast", "tower:type": "communication", "operator": "Kcell",
                "communication:mobile_phone": "gsm;umts", "communication:4G": "yes"}
        self.assertEqual(tower_evidence(tags), ("mobile_phone_tag", ["GSM", "UMTS", "LTE"], {"operator": "Kcell"}))
        self.assertIsNone(tower_evidence({"man_made": "tower", "tower:type": "communication", "communication:radio": "yes"}))
        self.assertIsNone(tower_evidence({"man_made": "mast", "tower:type": "communication", "communication:mobile_phone": "no"}))
        region = box(53, 43, 54, 44)
        [(_, area, props)] = tower_footprints({("node", 1): (Point(53.5, 43.5), tags, tower_evidence(tags))}, region)
        self.assertEqual(props["radio_radii_m"], {"GSM": 15_000, "UMTS": 10_000, "LTE": 8_000})
        self.assertEqual((props["osm_id"], props["status"], props["confidence"]), (1, "inferred", "low"))
        self.assertTrue(metric(region).covers(area))

    def test_edge_overlap_and_empty_model(self):
        osm = [("osm", box(0, 0, 4, 2), {})]
        cells = [("cell", box(3, 0, 6, 2), {})]
        line = LineString([(0, 1), (10, 1)])
        self.assertTrue(CoverageIndex(osm).classify(line)[0])
        self.assertFalse(CoverageIndex(osm, cells).classify(line)[0])
        self.assertFalse(CoverageIndex([("osm", box(0, 0, 5, 2), {})]).classify(line)[0])
        self.assertEqual(CoverageIndex([]).classify(line)[1]["status"], "unknown")

    def test_reports_lift_only_edges_near_the_place(self):
        near = [("report-a", box(0, 0, 4, 2), {}), ("report-b", box(4, 0, 6, 2), {})]
        index = CoverageIndex([], reported_rows=near)
        no_coverage, coverage, flag = index.classify(LineString([(0, 1), (10, 1)]))
        self.assertFalse(no_coverage)
        self.assertIn("report-a, report-b", coverage["source"])
        self.assertEqual((flag["status"], flag["confidence"]), ("inferred", "low"))
        self.assertTrue(index.classify(LineString([(0, 1), (20, 1)]))[0])

    def test_published_reports_are_valid_and_planned_works_stay_out(self):
        reports = load_reports(DATASET)
        beket = reports["beeline2022i-beket"]
        self.assertEqual((beket["operator"], beket["status"], beket["confidence"]), ("Beeline", "reported", "medium"))
        self.assertNotIn("планир", " ".join(report["quote"] for report in reports.values()).lower())
        self.assertIsNone(reports["region2021-tolep"]["osm"])

    def test_report_anchor_must_keep_its_pinned_name(self):
        places = ReportedPlaces({"a": {"osm": {"type": "node", "id": 1, "name": "Beki"}}})
        with self.assertRaises(ValueError):
            places.add(("node", 1), {"name": "Other"}, [(52.0, 43.0)])
        with self.assertRaises(ValueError):
            places.footprints(box(50, 41, 56, 46))

    def test_terrain_horizon(self):
        distances = [250, 500, 750, 1000]
        self.assertEqual(shadow_distance(distances, [0, 0, 0, 0], 30), 1000)
        self.assertEqual(shadow_distance(distances, [0, 90, 0, 0], 30), 500)


if __name__ == "__main__":
    unittest.main()
