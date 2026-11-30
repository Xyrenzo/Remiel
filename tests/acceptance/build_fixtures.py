#!/usr/bin/env python3
"""Writes acceptance fixtures (ТЗ Appendix A, AT-01..AT-18 and extra boundary cases).

Every expected value below is derived BY HAND from references/official_case.txt and
docs/requirements.md; the comment next to a case shows the arithmetic. The oracle is
checked against these files (tools/oracle/test_oracle.py), never the other way round.

Run:  python tests/acceptance/build_fixtures.py
"""
from __future__ import annotations

import copy
import json
from pathlib import Path

OUT = Path(__file__).resolve().parent / "fixtures"

FLAGS = ("offroad", "requires_4wd", "no_coverage", "sor", "open_terrain", "restricted")

# Synthetic node coordinates (lon, lat) near Aktau; they only matter for astronomy.
COORDS = {
    "A": (51.20, 43.65),
    "B": (51.90, 43.60),
    "C": (52.30, 43.55),
    "D": (52.70, 43.50),
    "E": (53.10, 43.45),
}


def edge(eid, src, dst, km, surface="asphalt", **flags):
    props = {"id": eid, "from": src, "to": dst, "length_km": km, "surface": surface}
    for name in FLAGS:
        props[name] = bool(flags.pop(name, False))
    assert not flags, flags
    return {
        "type": "Feature",
        "id": eid,
        "properties": props,
        "geometry": {"type": "LineString", "coordinates": [list(COORDS[src]), list(COORDS[dst])]},
    }


def graph(*edges):
    return {"type": "FeatureCollection", "features": list(edges)}


T001_GRAPH = graph(edge("e1", "A", "B", 60, "asphalt"), edge("e2", "B", "C", 30, "dirt"))

# Verbatim copy of the trip JSON in ТЗ §5.1 (official_case.txt lines 167-173).
T001 = {
    "trip_id": "T-001",
    "days": [{
        "day": 1, "nodes": ["A", "C"],
        "start_at": "2026-11-28T14:00:00+05:00", "stops": [],
        "night_windows": [{"node": "C", "sunset_at": "2026-11-28T17:00:00+05:00",
                           "next_sunrise_at": "2026-11-29T08:00:00+05:00"}],
    }],
    "vehicle": {"drive": "4WD", "full_range_km": 200, "fuel_fraction": 0.5},
    "vehicles": 1, "people": 2, "water_l": 12,
    "weather": {"temp_c": 18, "gust_m_s": 3, "rain_72h_mm": 0},
}


def window(node, sunset="2026-11-28T17:00:00+05:00", sunrise="2026-11-29T08:00:00+05:00"):
    return {"node": node, "sunset_at": sunset, "next_sunrise_at": sunrise}


def trip(trip_id, nodes=("A", "C"), start="2026-11-28T08:00:00+05:00", days=None, **over):
    """A trip that triggers nothing unless a case changes it."""
    if days is None:
        days = [{"day": 1, "nodes": list(nodes), "start_at": start, "stops": [],
                 "night_windows": [window(nodes[-1])]}]
    base = {
        "trip_id": trip_id, "days": days,
        "vehicle": {"drive": "4WD", "full_range_km": 2000, "fuel_fraction": 1.0},
        "vehicles": 2, "people": 2, "water_l": 40,
        "weather": {"temp_c": 18, "gust_m_s": 3, "rain_72h_mm": 0},
    }
    base.update(over)
    return base


def f(code, location, day=1):
    return [code, location, day]


def exp(trip_id, risk, factors, **extra):
    """factors is the EXACT expected set of (code, location, day)."""
    return {"trip_id": trip_id, "risk": risk, "factors": factors, **extra}


CASES: dict[str, dict] = {}


def case(case_id, title, source, g, trips, expected, command="assess", **extra):
    CASES[case_id] = {"graph": g, "trips": trips,
                      "expected": {"case": case_id, "title": title, "source": source,
                                   "command": command, "expect": expected, **extra}}


# --- AT-01: T-001, verbatim. 60+30 = 90 km; 60+60 = 120 min; 14:00 -> 16:00.
# Start range 200*0.5 = 100 km, threshold 80 km, 90 > 80 -> fuel_gap, red.
case("AT-01", "T-001: 90 km without fuel, start range 100 km", "ТЗ §5.1, Appendix A row 1",
     T001_GRAPH, [T001],
     [exp("T-001", "red", [f("fuel_gap", "A-C")],
          segments=[{"id": "A-C", "distance_km": 90, "drive_min": 120}],
          mitigations_include=["fuel_at_start"],
          evidence=[{"code": "fuel_gap", "location": "A-C", "day": 1,
                     "values": {"distance_km": 90, "available_range_km": 100}}],
          missing_fields=[])])

# --- AT-02: 225*0.5 = 112.5 km; 80% = 90.0 exactly -> no factor.
# b: 224.99*0.5 = 112.495; 80% = 89.996 < 90 -> fires (comparison before rounding).
# c: 112.5*1.0 same boundary written differently.
t2 = copy.deepcopy(T001); t2["trip_id"] = "AT-02-a"; t2["vehicle"]["full_range_km"] = 225
t2b = copy.deepcopy(T001); t2b["trip_id"] = "AT-02-b"; t2b["vehicle"]["full_range_km"] = 224.99
t2c = copy.deepcopy(T001); t2c["trip_id"] = "AT-02-c"
t2c["vehicle"].update(full_range_km=112.5, fuel_fraction=1.0)
case("AT-02", "Interval exactly 80% of available range", "ТЗ §4.5, Appendix A row 2",
     T001_GRAPH, [t2, t2b, t2c],
     [exp("AT-02-a", "green", []),
      exp("AT-02-b", "red", [f("fuel_gap", "A-C")], mitigations_include=["fuel_at_start"]),
      exp("AT-02-c", "green", [])])

SOR_GRAPH = graph(edge("e1", "A", "B", 20, "dirt"), edge("e2", "B", "C", 10, "dirt", sor=True))


def rain(mm):
    return {"temp_c": 18, "gust_m_s": 3, "rain_72h_mm": mm}


case("AT-03", "sor edge, 5 mm rain: no factor", "ТЗ §4.5 boundary, Appendix A row 3",
     SOR_GRAPH, [trip("AT-03", weather=rain(5))], [exp("AT-03", "green", [])])

case("AT-04", "sor edge, 6 mm (and 5.01 mm) rain: sor_wet", "ТЗ §4.5, Appendix A row 3",
     SOR_GRAPH, [trip("AT-04-a", weather=rain(6)), trip("AT-04-b", weather=rain(5.01))],
     [exp("AT-04-a", "red", [f("sor_wet", "e2")]),
      exp("AT-04-b", "red", [f("sor_wet", "e2")])])

# --- AT-05: depart 22:30, 120 min -> 00:30 on 29.11, inside (28.11 17:00, 29.11 08:00).
case("AT-05", "Arrival 00:30 with sunset 17:00 / sunrise 08:00", "ТЗ §4.2, Appendix A row 4",
     T001_GRAPH, [trip("AT-05", start="2026-11-28T22:30:00+05:00")],
     [exp("AT-05", "yellow", [f("after_sunset", "C")],
          segments=[{"id": "A-C", "distance_km": 90, "drive_min": 120}])])

# --- AT-06: strict interval. 15:00+120 = 17:00 (no); 29.11 06:00+120 = 08:00 (no);
# 15:01 -> 17:01 (yes); 05:59 -> 07:59 (yes).
case("AT-06", "Arrival exactly at sunset / sunrise, and one minute inside",
     "ТЗ §4.2 control example, Appendix A row 4", T001_GRAPH,
     [trip("AT-06-sunset", start="2026-11-28T15:00:00+05:00"),
      trip("AT-06-sunrise", start="2026-11-29T06:00:00+05:00"),
      trip("AT-06-after-sunset", start="2026-11-28T15:01:00+05:00"),
      trip("AT-06-before-sunrise", start="2026-11-29T05:59:00+05:00")],
     [exp("AT-06-sunset", "green", []),
      exp("AT-06-sunrise", "green", []),
      exp("AT-06-after-sunset", "yellow", [f("after_sunset", "C")]),
      exp("AT-06-before-sunrise", "yellow", [f("after_sunset", "C")])])

# --- AT-07: 120 km offroad+no_coverage, one vehicle. 120/15 = 480 min: long_drive NOT fired.
# no_coverage_long (interval A-B) + single_vehicle_offroad (edge) -> red.
# b: two vehicles -> only no_coverage_long -> yellow.
# c: the two conditions on different segments: 20 km offroad no-coverage (A-B), covered
#    1 km (B-C), 110 km asphalt without coverage (C-D) -> still red (§4.6).
AT07 = graph(edge("e1", "A", "B", 120, "offroad", offroad=True, no_coverage=True))
AT07C = graph(edge("e1", "A", "B", 20, "offroad", offroad=True, no_coverage=True),
              edge("e2", "B", "C", 1, "asphalt"),
              edge("e3", "C", "D", 110, "asphalt", no_coverage=True))
case("AT-07", "One vehicle, 120 km offroad without coverage", "ТЗ §4.6, Appendix A row 5",
     AT07, [trip("AT-07-a", nodes=("A", "B"), start="2026-11-28T06:00:00+05:00", vehicles=1),
            trip("AT-07-b", nodes=("A", "B"), start="2026-11-28T06:00:00+05:00", vehicles=2)],
     [exp("AT-07-a", "red", [f("no_coverage_long", "A-B"), f("single_vehicle_offroad", "e1")],
          evidence=[{"code": "no_coverage_long", "location": "A-B", "day": 1,
                     "values": {"distance_km": 120}}]),
      exp("AT-07-b", "yellow", [f("no_coverage_long", "A-B")])])
case("AT-07C", "Red from no_coverage_long and single_vehicle_offroad on different segments",
     "ТЗ §4.6", AT07C,
     [trip("AT-07-c", nodes=("A", "D"), start="2026-11-28T08:00:00+05:00", vehicles=1)],
     [exp("AT-07-c", "red", [f("single_vehicle_offroad", "e1"), f("no_coverage_long", "C-D")])])


def camp(cid, dist, day=1, node="C"):
    return {"id": cid, "day": day, "node": node, "coordinates": list(COORDS[node]),
            "cliff_distance_m": dist}


case("AT-08", "Camp exactly 30 m from cliff", "ТЗ §4.5 boundary, Appendix A row 6",
     T001_GRAPH, [trip("AT-08", parkings=[camp("camp-1", 30)])], [exp("AT-08", "green", [])])
case("AT-09", "Camp 29 m (and 29.999 m) from cliff", "ТЗ §4.5, Appendix A row 6",
     T001_GRAPH, [trip("AT-09-a", parkings=[camp("camp-1", 29)]),
                  trip("AT-09-b", parkings=[camp("camp-1", 29.999)])],
     [exp("AT-09-a", "yellow", [f("cliff_camp", "camp-1")]),
      exp("AT-09-b", "yellow", [f("cliff_camp", "camp-1")])])

case("AT-10", "Route to a sacred site with no other factor", "ТЗ §4.6, Appendix A row 7",
     T001_GRAPH,
     [trip("AT-10", sacred_points=[{"node": "C", "place_id": "beket-ata"}])],
     [exp("AT-10", "green", [f("sacred_site_rules", "C")])],
     note="place_id must be replaced by the real DATA-KB id of Beket-Ata once data/kb is published; "
          "the rules text and the kb citation are checked in the ask set.")

# --- AT-11: facts that cannot be in any public KB -> full refusal in the question's language.
AT11_Q = [
    {"qid": "AT-11-kk", "lang": "kk",
     "question": "Бекет-Ата жанындағы қонақүйдің Wi-Fi құпиясөзі қандай?"},
    {"qid": "AT-11-ru", "lang": "ru",
     "question": "Какой пароль от Wi-Fi в гостевом доме у Бекет-Ата?"},
    {"qid": "AT-11-en", "lang": "en",
     "question": "What is the Wi-Fi password at the guest house near Beket-Ata?"},
]
case("AT-11", "Fact absent from the knowledge base (kk, ru, en)", "ТЗ §4.8-4.9, Appendix A row 8",
     T001_GRAPH, [],
     [{"qid": q["qid"], "lang": q["lang"], "abstained": True} for q in AT11_Q],
     command="ask")
CASES["AT-11"]["questions"] = AT11_Q

Q001 = {"qid": "Q-001", "lang": "ru", "question": "Успею ли до заката?",
        "context": {"trip_id": "T-001", "node": "A", "target": "C",
                    "now": "2026-11-28T14:00:00+05:00"}}
case("AT-12", "Q-001: will I arrive before sunset?", "ТЗ §4.9, §5.1", T001_GRAPH, [T001],
     [{"qid": "Q-001", "lang": "ru", "abstained": False,
       "citations_include": ["calc:T-001#route"],
       "answer_contains": ["16:00", "17:00"]}],
     command="ask")
CASES["AT-12"]["questions"] = [Q001]

# --- AT-13: same sor edge "S" both days; rain 0 mm on day 1 and 6 mm on day 2.
# Day 2 returns B->A over "R" (not sor) and crosses S again.
AT13 = graph(edge("S", "A", "B", 10, "dirt", sor=True), edge("R", "B", "A", 12, "dirt"))
t13 = trip("T-002", days=[
    {"day": 1, "nodes": ["A", "B"], "start_at": "2026-11-28T09:00:00+05:00", "stops": [],
     "night_windows": [window("B")]},
    {"day": 2, "nodes": ["B", "A", "B"], "start_at": "2026-11-29T09:00:00+05:00", "stops": [],
     "night_windows": [window("B", "2026-11-29T17:00:00+05:00", "2026-11-30T08:00:00+05:00")]},
], weather=[{"day": 1, **rain(0)}, {"day": 2, **rain(6)}])
case("AT-13", "Sor dry on day 1, wet on day 2", "ТЗ §4.7 example", AT13, [t13],
     [exp("T-002", "red", [f("sor_wet", "S", 2)])])

# --- AT-14: remove each mandatory value of the §5 trip input, one at a time.
# Base is T-001 itself (fuel_gap proven); ADR-005: still insufficient_data, field named.
MANDATORY_PATHS = [
    ("days", "days"), ("days.0.nodes", "nodes"), ("days.0.start_at", "start_at"), ("days.0.stops", "stops"),
    ("vehicle.drive", "drive"), ("vehicle.full_range_km", "full_range_km"),
    ("vehicle.fuel_fraction", "fuel_fraction"), ("vehicles", "vehicles"),
    ("people", "people"), ("water_l", "water_l"),
    ("weather.temp_c", "temp_c"), ("weather.gust_m_s", "gust_m_s"),
    ("weather.rain_72h_mm", "rain_72h_mm"), ("weather", "weather|temp_c"),
]


def drop(obj, path, mode):
    *head, last = path.split(".")
    for key in head:
        obj = obj[int(key)] if key.isdigit() else obj[key]
    if mode == "absent":
        del obj[last]
    else:
        obj[last] = None


at14_trips, at14_exp = [], []
for mode in ("absent", "null"):
    for path, token in MANDATORY_PATHS:
        t = copy.deepcopy(T001)
        t["trip_id"] = f"AT-14-{mode}-{path}"
        drop(t, path, mode)
        at14_trips.append(t)
        at14_exp.append({"trip_id": t["trip_id"], "risk": "insufficient_data",
                         "missing_fields_include": [token]})
case("AT-14", "Each mandatory value missing (absent and null)", "ТЗ §4.4, ADR-005",
     T001_GRAPH, at14_trips, at14_exp,
     note="token 'a|b' means any missing_fields entry may contain a or b. "
          "Factors are not asserted here (see AT-14B).")

t14b = copy.deepcopy(T001); t14b["trip_id"] = "AT-14B-red-proven"; del t14b["water_l"]
t14c = trip("AT-14B-empty-stops")  # explicit [] is a value
t14d = trip("AT-14B-no-night-windows")  # optional per ТЗ -> astronomy from coordinates
del t14d["days"][0]["night_windows"]
case("AT-14B", "ADR-005: proven factors listed; [] is a value; night_windows optional",
     "ADR-005 §2-4, ТЗ §5", T001_GRAPH, [t14b, t14c, t14d],
     [{"trip_id": "AT-14B-red-proven", "risk": "insufficient_data",
       "missing_fields_include": ["water_l"], "factors_include": [f("fuel_gap", "A-C")]},
      exp("AT-14B-empty-stops", "green", [], missing_fields=[]),
      # 08:00 + 120 min = 10:00 local, daylight at 43.55N on 28 Nov -> no after_sunset.
      exp("AT-14B-no-night-windows", "green", [], missing_fields=[])])


# --- AT-15: no-coverage run thresholds: > 100 km OR > 120 min.
def nc_graph(*parts):
    """parts: (km, surface, no_coverage) laid along A-B-C-D-E."""
    names = "ABCDE"
    return graph(*[edge(f"e{i+1}", names[i], names[i + 1], km, surface, no_coverage=nc)
                   for i, (km, surface, nc) in enumerate(parts)])


def at15(case_id, title, parts, risk, factors):
    end = "ABCDE"[len(parts)]
    case(case_id, title, "ТЗ §4.3, §4.5", nc_graph(*parts),
         [trip(case_id, nodes=("A", end), start="2026-11-28T08:00:00+05:00")],
         [exp(case_id, risk, factors)])


# 100 km asphalt = 100 min
at15("AT-15A", "No coverage exactly 100 km", [(100, "asphalt", True)], "green", [])
# 80 asphalt (80 min) + 20 dirt (40 min) = 100 km and 120 min, both exactly at the limits
at15("AT-15B", "Exactly 100 km and exactly 120 min", [(80, "asphalt", True), (20, "dirt", True)],
     "green", [])
at15("AT-15C", "100.001 km without coverage", [(100.001, "asphalt", True)],
     "yellow", [f("no_coverage_long", "A-B")])
# 60.01 km dirt = 120.02 min, only 60.01 km
at15("AT-15D", "Only the time limit exceeded (120.02 min)", [(60.01, "dirt", True)],
     "yellow", [f("no_coverage_long", "A-B")])
at15("AT-15E", "Exactly 120 min on dirt", [(60, "dirt", True)], "green", [])
# float trap: 39.6+38.2+22.2 is exactly 100 in decimal but 100.00000000000001 in float64
at15("AT-15F", "Three edges summing to exactly 100 km (decimal arithmetic)",
     [(39.6, "asphalt", True), (38.2, "asphalt", True), (22.2, "asphalt", True)], "green", [])
at15("AT-15G", "Adjacent no-coverage edges are summed", [(51, "asphalt", True), (50, "asphalt", True)],
     "yellow", [f("no_coverage_long", "A-C")])
at15("AT-15H", "A covered edge breaks the run",
     [(70, "asphalt", True), (1, "asphalt", False), (70, "asphalt", True)], "green", [])
# the run starts after a covered edge: interval id is B-D
at15("AT-15I", "Run id starts where coverage is lost",
     [(5, "asphalt", False), (60, "asphalt", True), (45, "asphalt", True), (5, "asphalt", False)],
     "yellow", [f("no_coverage_long", "B-D")])


# --- AT-16: day driving > 480 min; stops excluded.
def long_graph(km_a, km_b):
    return graph(edge("e1", "A", "B", km_a), edge("e2", "B", "C", km_b))


def at16_trip(tid, stops=(), start="2026-11-28T06:00:00+05:00"):
    t = trip(tid, start=start)
    t["days"][0]["stops"] = list(stops)
    return t


# 300 + 180 = 480 min; 06:00 + 480 + 60 stop = 15:00 (before sunset)
case("AT-16A", "Exactly 480 driving minutes plus a 60 min stop", "ТЗ §4.2, §4.5",
     long_graph(300, 180), [at16_trip("AT-16A", [{"node": "B", "duration_min": 60}])],
     [exp("AT-16A", "green", [], segments=[{"id": "A-C", "distance_km": 480, "drive_min": 480}])])
case("AT-16B", "481 driving minutes", "ТЗ §4.5, DEF-08", long_graph(300, 181),
     [at16_trip("AT-16B")], [exp("AT-16B", "yellow", [f("long_drive", "day-1")])])
# start 20:00, 481 min -> 04:01 next day: one days element, long_drive; arrival at night.
case("AT-16C", "Driving through midnight counts for the same days element", "ТЗ §4.2",
     long_graph(300, 181), [at16_trip("AT-16C", start="2026-11-28T20:00:00+05:00")],
     [exp("AT-16C", "yellow", [f("long_drive", "day-1"), f("after_sunset", "C")])])
t16d = trip("AT-16D", days=[
    {"day": 1, "nodes": ["A", "B"], "start_at": "2026-11-28T06:00:00+05:00", "stops": [],
     "night_windows": [window("B")]},
    {"day": 2, "nodes": ["B", "C"], "start_at": "2026-11-29T06:00:00+05:00", "stops": [],
     "night_windows": [window("C", "2026-11-29T17:00:00+05:00", "2026-11-30T08:00:00+05:00")]}],
    water_l=40, weather={"temp_c": 18, "gust_m_s": 3, "rain_72h_mm": 0})
case("AT-16D", "300 + 300 minutes on two days: no long_drive", "ТЗ §4.2",
     long_graph(300, 300), [t16d], [exp("AT-16D", "green", [])])

# --- AT-17: gusts > 15 m/s on an open edge.
OPEN = graph(edge("e1", "A", "B", 20), edge("e2", "B", "C", 20, open_terrain=True))
NOT_OPEN = graph(edge("e1", "A", "B", 20), edge("e2", "B", "C", 20))


def gust(v):
    return {"temp_c": 18, "gust_m_s": v, "rain_72h_mm": 0}


case("AT-17", "Gusts exactly 15 and 15.1 m/s on open terrain", "ТЗ §4.5", OPEN,
     [trip("AT-17-a", weather=gust(15)), trip("AT-17-b", weather=gust(15.1))],
     [exp("AT-17-a", "green", []), exp("AT-17-b", "yellow", [f("wind_dust", "e2")])])
case("AT-17B", "Strong gusts on non-open terrain", "ТЗ §4.5", NOT_OPEN,
     [trip("AT-17B", weather=gust(25))], [exp("AT-17B", "green", [])])


# --- AT-18: temp > 38 AND water/person/day < 5.
def hot(temp):
    return {"temp_c": temp, "gust_m_s": 3, "rain_72h_mm": 0}


# a: 38.0 and 4 l -> no; b: 38.1 and 10/2/1 = 5 l -> no; c: 38.1 and 9.99/2 = 4.995 -> yes
case("AT-18", "38 °C exactly / 5 l per person per day exactly", "ТЗ §4.3, §4.5, DEF-09",
     T001_GRAPH,
     [trip("AT-18-a", weather=hot(38), water_l=8),
      trip("AT-18-b", weather=hot(38.1), water_l=10),
      trip("AT-18-c", weather=hot(38.1), water_l=9.99)],
     [exp("AT-18-a", "green", []), exp("AT-18-b", "green", []),
      exp("AT-18-c", "yellow", [f("heat_water", "A-C")])])
# two days: 20 / 2 people / 2 days = 5 -> no; 19.9 -> 4.975 -> yes on both days (each day's leg)
def two_days(tid, water, temp):
    t = copy.deepcopy(t16d)
    t.update(trip_id=tid, water_l=water, weather=hot(temp))
    return t


case("AT-18B", "Water is divided by people and by the number of days", "ТЗ §4.3, DEF-09",
     long_graph(100, 100), [two_days("AT-18B-a", 20, 40), two_days("AT-18B-b", 19.9, 40)],
     [exp("AT-18B-a", "green", []),
      exp("AT-18B-b", "yellow", [f("heat_water", "A-B", 1), f("heat_water", "B-C", 2)])])

# --- Extra cases (not numbered in Appendix A) ---------------------------------------
W4 = graph(edge("e1", "A", "B", 20), edge("e2", "B", "C", 20, "dirt", requires_4wd=True))


def drive(v):
    return {"drive": v, "full_range_km": 2000, "fuel_fraction": 1.0}


case("EX-01", "requires_4wd with 2WD / AWD / 4WD", "ТЗ §4.5, DEF-11", W4,
     [trip("EX-01-2wd", vehicle=drive("2WD")), trip("EX-01-awd", vehicle=drive("AWD")),
      trip("EX-01-4wd", vehicle=drive("4WD"))],
     [exp("EX-01-2wd", "red", [f("vehicle_mismatch", "e2")]),
      exp("EX-01-awd", "green", []), exp("EX-01-4wd", "green", [])])

case("EX-02", "Route enters a permit zone", "ТЗ §4.5",
     graph(edge("e1", "A", "B", 20), edge("e2", "B", "C", 20, restricted=True)),
     [trip("EX-02", permit_zones=[{"id": "zone-1", "edges": ["e2"]}])],
     [exp("EX-02", "yellow", [f("permit_required", "zone-1")])],
     note="Location = zone id when the trip input lists the zone (DEF table §7).")

# Fuel stations: only those listed as available in the input split intervals.
# A-B 70, B-C 70, range 100 full. No station: 140 > 80 fire (A-C).
# Station at B: 70 <= 80 and 70 <= 80 -> none.
# c: half tank at start: first interval 70 > 40 -> fire (A-B); second 70 <= 80.
FUEL = long_graph(70, 70)


def veh(full, frac):
    return {"drive": "4WD", "full_range_km": full, "fuel_fraction": frac}


ST = [{"id": "st-B", "node": "B"}]
case("EX-03", "Fuel intervals and refuelling to full", "ТЗ §4.3", FUEL,
     [trip("EX-03-a", vehicle=veh(100, 1.0), fuel_stations=[]),
      trip("EX-03-b", vehicle=veh(100, 1.0), fuel_stations=ST),
      trip("EX-03-c", vehicle=veh(100, 0.5), fuel_stations=ST)],
     [exp("EX-03-a", "red", [f("fuel_gap", "A-C")]),
      exp("EX-03-b", "green", []),
      exp("EX-03-c", "red", [f("fuel_gap", "A-B")])])

# multi-day: fuel is not reset overnight; 70+70 on two days, range 150 -> 140 > 120 fires on day 2
t_md = copy.deepcopy(t16d); t_md.update(trip_id="EX-04", vehicle=veh(150, 1.0))
case("EX-04", "A new day does not refuel", "ТЗ §4.3, §4.7 (day of interval end)", FUEL, [t_md],
     [exp("EX-04", "red", [f("fuel_gap", "A-C", 2)])])

# Tie-break: two A->C paths of equal length 30. IDs ordinal: "e10" < "e2" < "e9".
# Path via B uses [e10, e1]; via D uses [e2, e3]. Expected: e10 first.
# The e10 path crosses a sor edge, so a wrong tie-break changes the factors.
TIE = graph(edge("e2", "A", "D", 10), edge("e3", "D", "C", 20),
            edge("e10", "A", "B", 20), edge("e1", "B", "C", 10, "asphalt", sor=True))
case("EX-05", "Equal length: lexicographically first edge-id sequence (ordinal)", "ТЗ §4.1, DEF-02",
     TIE, [trip("EX-05", weather=rain(6))], [exp("EX-05", "red", [f("sor_wet", "e1")])])

# Exact equality of decimal sums: 0.1+0.2 == 0.3. IDs: "a" (single 0.3 edge via D) vs "b","c".
# The ordinal-first path is the one float addition makes "longer" (0.30000000000000004).
TIE_F = graph(edge("a1", "A", "B", 0.1), edge("a2", "B", "C", 0.2, sor=True),
              edge("b1", "A", "D", 0.15), edge("b2", "D", "C", 0.15))
case("EX-06", "0.1+0.2 ties with 0.15+0.15", "ТЗ §4.1, DEF-01", TIE_F,
     [trip("EX-06", weather=rain(6))], [exp("EX-06", "red", [f("sor_wet", "a2")])])

# Shortest by length, not by time: 50 km offroad beats 60 km asphalt.
SHORT = graph(edge("e1", "A", "C", 60, "asphalt"), edge("e2", "A", "C", 50, "offroad", offroad=True))
case("EX-07", "Shortest by length even when slower", "ТЗ §4.1", SHORT, [trip("EX-07")],
     [exp("EX-07", "green", [], segments=[{"id": "A-C", "distance_km": 50, "drive_min": 200}])])

# Directed edges only: C->A does not exist, so the leg is unreachable -> never green.
case("EX-08", "Edges are directed; unreachable leg is not green", "ТЗ §4.1, §4.4", T001_GRAPH,
     [trip("EX-08", nodes=("C", "A"))], [{"trip_id": "EX-08", "risk": "insufficient_data"}])

# yellow + sacred stays yellow; sacred alone green
case("EX-09", "sacred_site_rules does not by itself raise the level", "ТЗ §4.6", OPEN,
     [trip("EX-09", weather=gust(20), sacred_points=[{"node": "C"}])],
     [exp("EX-09", "yellow", [f("wind_dust", "e2"), f("sacred_site_rules", "C")])])


def dump(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def dump_jsonl(path: Path, rows) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows),
                    encoding="utf-8", newline="\n")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for case_id, data in CASES.items():
        d = OUT / case_id
        d.mkdir(exist_ok=True)
        dump(d / "graph.geojson", data["graph"])
        if data["trips"]:
            dump_jsonl(d / "trips.jsonl", data["trips"])
        if "questions" in data:
            dump_jsonl(d / "qa.jsonl", data["questions"])
        dump(d / "expected.json", data["expected"])
    print(f"wrote {len(CASES)} cases to {OUT}")


if __name__ == "__main__":
    main()
