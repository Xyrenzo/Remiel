"""Scenario assumptions on the unmodified, pinned Mangystau road graph."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from oracle import Graph

DATA = Path(__file__).resolve().parents[2] / "data"
AKTAU = "1975554977"
ZHANAOZEN = "5280310121"
BEINEU = "7286834630"
SHETPE = "521833056"
BEKET = "12819217452"
BOZZHYRA = "12703490120"
VIEWPOINT = "5592826763"
TORYSH = "12804546796"
TUZBAIR_VIEW = "12830510966"
SULTAN_EPE = "3731486242"
YBYKTY = "12804974495"
SOR_APPROACH = "3787691215"
SOR_EXIT = "3787691214"
SHETPE_STATION = "14231611843"


def region_trips(label):
    graph_path = DATA / "geo" / "roads.geojson"
    if not graph_path.exists():
        raise SystemExit("Run node tools/data/geo/materialize.ts before generating trip datasets")
    manifest = json.loads((DATA / "geo" / "geo-build.json").read_text(encoding="utf-8"))
    expected = manifest["outputs"]["roads.geojson"]["sha256"]
    with graph_path.open("rb") as graph_file:
        assert hashlib.file_digest(graph_file, "sha256").hexdigest() == expected
    graph = Graph.load(graph_path)

    def scenario(split, name, legs, *, start="08:00", date="2026-11-28",
                 fuel=1, range_km=700, vehicles=2, drive="4wd", water=24,
                 temp=20, gust=9, rain=0, stops=(), stations=(), sacred=(),
                 parking=None, want=()):
        days = [{"day": i, "nodes": list(nodes),
                 "start_at": f"{date if i == 1 else '2026-11-29'}T{start}:00+05:00",
                 "stops": [{"node": stop, "duration_min": minutes}
                           for day, stop, minutes in stops if day == i]}
                for i, nodes in enumerate(legs, 1)]
        trip = {
            "trip_id": f"RG-{name}", "days": days,
            "vehicle": {"drive": drive, "full_range_km": range_km, "fuel_fraction": fuel},
            "vehicles": vehicles, "water_l": water, "people": 2,
            "weather": {"rain_72h_mm": rain, "temp_c": temp, "gust_m_s": gust},
            "fuel_stations": [{"id": "fuel-n2362018783", "node": SHETPE_STATION,
                               "available": available} for available in stations],
            "sacred_points": [{"node": node, "place_id": place} for node, place in sacred],
        }
        if parking:
            trip["parkings"] = [{**parking, "coordinates": list(graph.coords[parking["node"]])}]
        item = label(trip, graph, "region", "scenario")
        assert not item["missing_fields"], (name, item["missing_fields"])
        actual = {factor["code"] for factor in item["factors"]}
        assert set(want) <= actual, (name, want, actual)
        item["synthetic"] = False  # Real graph and named destinations, assumed travel inputs.
        return split, trip, item

    # Hold out full scenario families where possible. Repeated routes test paired thresholds.
    yield scenario("train", "aktau-zhanaozen", [(AKTAU, ZHANAOZEN)], drive="fwd")
    yield scenario("train", "aktau-zhanaozen-low-fuel", [(AKTAU, ZHANAOZEN)],
                   range_km=400, fuel=0.4, want=("fuel_gap",))
    yield scenario("train", "zhanaozen-aktau", [(ZHANAOZEN, AKTAU)], drive="fwd")
    yield scenario("train", "aktau-shetpe", [(AKTAU, SHETPE)], drive="fwd")
    yield scenario("train", "aktau-shetpe-gusts", [(AKTAU, SHETPE)],
                   gust=17, want=("wind_dust",))
    yield scenario("train", "shetpe-aktau-evening", [(SHETPE, AKTAU)],
                   start="16:00", want=("after_sunset",))
    yield scenario("train", "shetpe-beineu", [(SHETPE, BEINEU)])
    yield scenario("train", "beineu-shetpe-low-fuel", [(BEINEU, SHETPE)],
                   range_km=570, fuel=0.52, want=("fuel_gap",))
    yield scenario("train", "beket-pilgrimage", [(ZHANAOZEN, BEKET)],
                   sacred=[(BEKET, "beket-ata")], want=("sacred_site_rules",))
    yield scenario("train", "beket-bozzhyra", [(ZHANAOZEN, BEKET, BOZZHYRA)],
                   sacred=[(BEKET, "beket-ata")], stops=[(1, BEKET, 60)],
                   want=("sacred_site_rules",))
    yield scenario("train", "torysh-shetpe-loop", [(AKTAU, TORYSH, SHETPE, AKTAU)],
                   stops=[(1, TORYSH, 45), (1, SHETPE, 30)])
    yield scenario("train", "aktau-shetpe-beineu-with-fuel",
                   [(AKTAU, SHETPE_STATION, BEINEU)], stations=[True], range_km=480)
    yield scenario("train", "aktau-shetpe-beineu-station-unavailable",
                   [(AKTAU, SHETPE_STATION, BEINEU)], stations=[False], range_km=480,
                   want=("fuel_gap",))
    yield scenario("val", "aktau-beineu-early", [(AKTAU, BEINEU)], start="07:30")
    yield scenario("val", "aktau-beineu-late", [(AKTAU, BEINEU)], start="13:30",
                   want=("after_sunset",))
    yield scenario("val", "beineu-zhanaozen-aktau", [(BEINEU, ZHANAOZEN, AKTAU)],
                   stops=[(1, ZHANAOZEN, 45)], want=("long_drive",))
    yield scenario("val", "sultan-epe-return", [(AKTAU, SULTAN_EPE), (SULTAN_EPE, AKTAU)],
                   sacred=[(SULTAN_EPE, "sultan-epe")], want=("sacred_site_rules",))
    yield scenario("val", "sultan-epe-solo", [(AKTAU, SULTAN_EPE)],
                   vehicles=1)
    yield scenario("val", "tuzbair-roundtrip", [(SHETPE, TUZBAIR_VIEW, SHETPE)],
                   vehicles=1, stops=[(1, TUZBAIR_VIEW, 45)])
    yield scenario("val", "tuzbair-beineu-two-days", [(SHETPE, TUZBAIR_VIEW), (TUZBAIR_VIEW, BEINEU)],
                   fuel=0.55, want=("fuel_gap",))
    yield scenario("val", "bozzhyra-hot", [(ZHANAOZEN, BOZZHYRA, VIEWPOINT)],
                   date="2026-07-25", temp=40, water=8, want=("heat_water",))
    yield scenario("val", "bozzhyra-hot-enough-water", [(ZHANAOZEN, BOZZHYRA, VIEWPOINT)],
                   date="2026-07-25", temp=40, water=10)
    yield scenario("val", "sor-approach-wet", [(ZHANAOZEN, SOR_APPROACH, SOR_EXIT)],
                   rain=7, want=("sor_wet",))
    yield scenario("val", "sor-approach-threshold", [(ZHANAOZEN, SOR_APPROACH, SOR_EXIT)],
                   rain=5)
    yield scenario("val", "ybykty-camp-scenario", [(AKTAU, YBYKTY)],
                   parking={"id": "qa-ybykty-camp", "node": YBYKTY, "cliff_distance_m": 18},
                   want=("cliff_camp",))
