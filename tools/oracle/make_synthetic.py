#!/usr/bin/env python3
"""Synthetic labelled trips (ТЗ §6.3). Deterministic: fixed seed, no clock, no network.

Every trip gets its own component of one combined synthetic graph, so a single
`--graph data/trips_graphs/synthetic.geojson` covers all of them. Two groups:

  * designed  - one scenario per factor boundary (positive + nearest negative), with
                values different from the acceptance fixtures;
  * mixed     - seeded random multi-day trips that combine several hazards, with a
                longer "decoy" edge that would change the factors if routing were wrong.

Each designed scenario states the intended (level, factor codes); generation fails if
the oracle disagrees with that intent, so a label is never "whatever the code said".

    python tools/oracle/make_synthetic.py
"""
from __future__ import annotations

import json
import random
import sys
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from oracle import Graph, assess  # noqa: E402

SEED = 20261129
FLAGS = ("offroad", "requires_4wd", "no_coverage", "sor", "open_terrain", "restricted")
TZ = "+05:00"


class Component:
    """A chain of edges `<prefix>-N0 -> <prefix>-N1 -> ...` plus optional decoys."""

    def __init__(self, prefix: str, lon: float, lat: float):
        self.prefix, self.lon, self.lat = prefix, lon, lat
        self.features: list[dict] = []
        self.nodes = [f"{prefix}-N0"]
        self.count = 0

    def coords(self, index: int) -> list[float]:
        return [round(self.lon + 0.12 * index, 5), round(self.lat - 0.015 * index, 5)]

    def _edge(self, src: int, dst: int, km: float, surface: str, flags: tuple) -> str:
        self.count += 1
        eid = f"{self.prefix}-e{self.count}"
        props = {"id": eid, "from": self.nodes[src], "to": self.nodes[dst],
                 "length_km": km, "surface": surface}
        props.update({name: name in flags for name in FLAGS})
        self.features.append({"type": "Feature", "id": eid, "properties": props,
                              "geometry": {"type": "LineString",
                                           "coordinates": [self.coords(src), self.coords(dst)]}})
        return eid

    def add(self, km: float, surface: str = "asphalt", *flags: str) -> str:
        """Append an edge to a new node; returns the new node id."""
        src = len(self.nodes) - 1
        self.nodes.append(f"{self.prefix}-N{len(self.nodes)}")
        self._edge(src, src + 1, km, surface, flags)
        return self.nodes[-1]

    def edge_id(self, number: int) -> str:
        return f"{self.prefix}-e{number}"

    def link(self, src: int, dst: int, km: float, surface: str = "asphalt", *flags: str) -> str:
        return self._edge(src, dst, km, surface, flags)


def at(day: int, hhmm: str) -> str:
    base = datetime(2026, 11, 28) + timedelta(days=day - 1)
    return f"{base:%Y-%m-%d}T{hhmm}:00{TZ}"


def window(node: str, day: int, sunset="17:55", sunrise="08:40") -> dict:
    return {"node": node, "sunset_at": at(day, sunset), "next_sunrise_at": at(day + 1, sunrise)}


def day(number: int, nodes: list[str], start="07:00", stops=(), windows=True, **extra) -> dict:
    value = {"day": number, "nodes": nodes, "start_at": at(number, start),
             "stops": [{"node": n, "duration_min": m} for n, m in stops]}
    if windows:
        value["night_windows"] = [window(nodes[-1], number)]
    value.update(extra)
    return value


def weather(temp=14, gust=6, rain=0, **extra) -> dict:
    return {"temp_c": temp, "gust_m_s": gust, "rain_72h_mm": rain, **extra}


def base(days: list[dict], **over) -> dict:
    trip = {"days": days,
            "vehicle": {"drive": "4WD", "full_range_km": 900, "fuel_fraction": 1.0},
            "vehicles": 2, "people": 3, "water_l": 90, "weather": weather(), "synthetic": True}
    trip.update(over)
    return trip


def car(drive="4WD", full=900, fraction=1.0) -> dict:
    return {"drive": drive, "full_range_km": full, "fuel_fraction": fraction}


# ---------------------------------------------------------------- designed scenarios
DESIGNED: list[tuple[str, callable, str, set[str]]] = []


def scenario(name: str, level: str, codes: str = ""):
    def register(fn):
        DESIGNED.append((name, fn, level, set(codes.split())))
        return fn
    return register


def chain(c: Component, *parts) -> list[str]:
    for part in parts:
        c.add(*part)
    return c.nodes


# fuel_gap -------------------------------------------------------------------------
@scenario("fuel-just-over", "red", "fuel_gap")
def _(c):
    n = chain(c, (150.2, "asphalt"), (89.9, "gravel"))  # 240.1 > 0.8 * 300 = 240
    return base([day(1, [n[0], n[2]])], vehicle=car(full=600, fraction=0.5))


@scenario("fuel-exact-80", "green")
def _(c):
    n = chain(c, (150.2, "asphalt"), (89.8, "gravel"))  # 240.0 == 80 %
    return base([day(1, [n[0], n[2]])], vehicle=car(full=600, fraction=0.5))


@scenario("fuel-station-splits", "green")
def _(c):
    n = chain(c, (170, "asphalt"), (160, "asphalt"))
    return base([day(1, [n[0], n[2]])], vehicle=car(full=400, fraction=0.6),
                fuel_stations=[{"node": n[1], "available": True}])


@scenario("fuel-station-unavailable", "red", "fuel_gap")
def _(c):
    n = chain(c, (170, "asphalt"), (160, "asphalt"))
    return base([day(1, [n[0], n[2]])], vehicle=car(full=400, fraction=0.6),
                fuel_stations=[{"node": n[1], "available": False}])


@scenario("fuel-station-off-route", "red", "fuel_gap")
def _(c):
    n = chain(c, (170, "asphalt"), (160, "asphalt"))
    c.nodes.append(f"{c.prefix}-OFF")
    c.link(1, 3, 12, "dirt")
    return base([day(1, [n[0], n[2]])], vehicle=car(full=400, fraction=0.6),
                fuel_stations=[{"node": f"{c.prefix}-OFF", "available": True}])


@scenario("fuel-two-days-second-interval", "red", "fuel_gap")
def _(c):
    n = chain(c, (130, "asphalt"), (110, "gravel"), (140, "gravel"))
    return base([day(1, [n[0], n[2]]), day(2, [n[2], n[3]])], vehicle=car(full=300),
                fuel_stations=[{"node": n[1], "available": True}])


# coverage + vehicles --------------------------------------------------------------
@scenario("nocov-101km-two-cars", "yellow", "no_coverage_long")
def _(c):
    n = chain(c, (40, "asphalt"), (61, "asphalt", "no_coverage"), (40.1, "asphalt", "no_coverage"),
              (8, "asphalt"))
    return base([day(1, [n[0], n[4]])])


@scenario("nocov-time-only", "yellow", "no_coverage_long")
def _(c):
    n = chain(c, (31, "offroad", "no_coverage", "offroad"))  # 124 min, 31 km
    return base([day(1, [n[0], n[1]])])


@scenario("nocov-short-single-offroad", "yellow", "single_vehicle_offroad")
def _(c):
    n = chain(c, (50, "asphalt"), (14, "offroad", "offroad", "no_coverage"))
    return base([day(1, [n[0], n[2]])], vehicles=1)


@scenario("nocov-single-offroad-red", "red", "no_coverage_long single_vehicle_offroad")
def _(c):
    n = chain(c, (70, "gravel", "no_coverage"), (22, "offroad", "offroad", "no_coverage"),
              (30, "dirt", "no_coverage"))
    return base([day(1, [n[0], n[3]])], vehicles=1)


@scenario("offroad-flag-on-dirt", "yellow", "single_vehicle_offroad")
def _(c):
    n = chain(c, (25, "dirt", "offroad", "no_coverage"))
    return base([day(1, [n[0], n[1]])], vehicles=1)


@scenario("offroad-with-coverage", "green")
def _(c):
    n = chain(c, (25, "offroad", "offroad"))
    return base([day(1, [n[0], n[1]])], vehicles=1)


@scenario("nocov-across-days", "yellow", "no_coverage_long")
def _(c):
    n = chain(c, (60, "asphalt", "no_coverage"), (55, "asphalt", "no_coverage"))
    return base([day(1, [n[0], n[1]]), day(2, [n[1], n[2]])])


# sor ------------------------------------------------------------------------------
@scenario("sor-5-1mm", "red", "sor_wet")
def _(c):
    n = chain(c, (80, "asphalt"), (18, "dirt", "sor"))
    return base([day(1, [n[0], n[2]])], weather=weather(rain=5.1))


@scenario("sor-exact-5mm", "green")
def _(c):
    n = chain(c, (80, "asphalt"), (18, "dirt", "sor"))
    return base([day(1, [n[0], n[2]])], weather=weather(rain=5))


@scenario("rain-without-sor", "green")
def _(c):
    n = chain(c, (80, "asphalt"), (18, "dirt"))
    return base([day(1, [n[0], n[2]])], weather=weather(rain=40))


@scenario("sor-edge-override", "red", "sor_wet")
def _(c):
    n = chain(c, (35, "gravel"), (12, "dirt", "sor"), (15, "dirt", "sor"))
    over = weather(rain=0, segments=[{"edge": c.edge_id(3), "rain_72h_mm": 11}])
    return base([day(1, [n[0], n[3]])], weather=over)


@scenario("sor-segment-override-day2", "red", "sor_wet")
def _(c):
    n = chain(c, (35, "gravel", "sor"), (28, "gravel"))
    per_day = [{"day": 1, **weather(rain=2)},
               {"day": 2, **weather(rain=2, segments=[{"segment": f"{c.nodes[0]}-{c.nodes[1]}",
                                                       "rain_72h_mm": 9}])}]
    c.link(2, 0, 70, "asphalt")
    return base([day(1, [n[0], n[2]]), day(2, [n[2], n[0], n[1]])], weather=per_day)


# after_sunset ---------------------------------------------------------------------
@scenario("arrive-late", "yellow", "after_sunset")
def _(c):
    n = chain(c, (180, "asphalt"), (45, "dirt"))  # 270 min; 14:00 -> 18:30
    return base([day(1, [n[0], n[2]], start="14:00")])


@scenario("arrive-one-minute-before-sunset", "green")
def _(c):
    n = chain(c, (180, "asphalt"), (45, "dirt"))  # 13:24 -> 17:54
    return base([day(1, [n[0], n[2]], start="13:24")])


@scenario("stop-pushes-after-sunset", "yellow", "after_sunset")
def _(c):
    n = chain(c, (180, "asphalt"), (45, "dirt"))  # 13:00 + 270 + 40 = 18:10
    return base([day(1, [n[0], n[2]], start="13:00", stops=[(n[1], 40)])])


@scenario("stop-at-destination-ignored", "green")
def _(c):
    n = chain(c, (180, "asphalt"), (45, "dirt"))  # 13:00 -> 17:30, dwell afterwards
    return base([day(1, [n[0], n[2]], start="13:00", stops=[(n[2], 120)])])


@scenario("intermediate-settlement-after-sunset", "yellow", "after_sunset")
def _(c):
    n = chain(c, (120, "asphalt"), (200, "asphalt"))  # first point reached 18:30
    return base([day(1, [n[0], n[1], n[2]], start="16:30", windows=False,
                     night_windows=[window(n[1], 1), window(n[2], 1)])])


@scenario("astronomy-clearly-night", "yellow", "after_sunset")
def _(c):
    n = chain(c, (150, "asphalt"))  # 17:30 -> 20:00 local, Aktau sunset ~18:00
    return base([day(1, [n[0], n[1]], start="17:30", windows=False)])


@scenario("astronomy-clearly-day", "green")
def _(c):
    n = chain(c, (150, "asphalt"))  # 10:00 -> 12:30
    return base([day(1, [n[0], n[1]], start="10:00", windows=False)])


@scenario("astronomy-predawn", "yellow", "after_sunset")
def _(c):
    n = chain(c, (90, "asphalt"))  # 05:00 -> 06:30, sunrise ~08:40
    return base([day(1, [n[0], n[1]], start="05:00", windows=False)])


# heat + water ----------------------------------------------------------------------
@scenario("heat-low-water", "yellow", "heat_water")
def _(c):
    n = chain(c, (95, "asphalt"), (30, "gravel"))
    return base([day(1, [n[0], n[2]])], weather=weather(temp=41), people=4, water_l=19.5)


@scenario("heat-water-exactly-5", "green")
def _(c):
    n = chain(c, (95, "asphalt"), (30, "gravel"))
    return base([day(1, [n[0], n[2]])], weather=weather(temp=41), people=4, water_l=20)


@scenario("water-low-38", "green")
def _(c):
    n = chain(c, (95, "asphalt"), (30, "gravel"))
    return base([day(1, [n[0], n[2]])], weather=weather(temp=38), people=4, water_l=8)


@scenario("heat-one-segment-day2", "yellow", "heat_water")
def _(c):
    n = chain(c, (95, "asphalt"), (60, "gravel"), (20, "dirt"))
    per_day = [{"day": 1, **weather(temp=36)},
               {"day": 2, **weather(temp=37, segments=[{"segment": f"{n[2]}-{n[3]}", "temp_c": 39.5}])}]
    return base([day(1, [n[0], n[1]]), day(2, [n[1], n[2], n[3]])], weather=per_day,
                people=2, water_l=18)


# vehicle ----------------------------------------------------------------------------
@scenario("mismatch-fwd", "red", "vehicle_mismatch")
def _(c):
    n = chain(c, (110, "asphalt"), (9, "dirt", "requires_4wd"))
    return base([day(1, [n[0], n[2]])], vehicle=car(drive="FWD"))


@scenario("mismatch-two-edges", "red", "vehicle_mismatch")
def _(c):
    n = chain(c, (20, "dirt", "requires_4wd"), (9, "gravel"), (7, "offroad", "requires_4wd"))
    return base([day(1, [n[0], n[3]])], vehicle=car(drive="2WD"))


@scenario("four-wd-ok", "green")
def _(c):
    n = chain(c, (110, "asphalt"), (9, "dirt", "requires_4wd"))
    return base([day(1, [n[0], n[2]])], vehicle=car(drive="4x4"))


# long_drive ------------------------------------------------------------------------
@scenario("long-day-asphalt", "yellow", "long_drive")
def _(c):
    n = chain(c, (260, "asphalt"), (160, "gravel"), (1, "dirt"))  # 260+240+2 = 502
    return base([day(1, [n[0], n[3]], start="06:00")])


@scenario("long-day-with-stops-not-counted", "green")
def _(c):
    n = chain(c, (240, "asphalt"), (159, "gravel"))  # 478.5 min + 90 stop
    return base([day(1, [n[0], n[2]], start="06:00", stops=[(n[1], 90)])])


@scenario("long-second-day-only", "yellow", "long_drive")
def _(c):
    n = chain(c, (100, "asphalt"), (330, "gravel"))  # day 2: 495 min
    return base([day(1, [n[0], n[1]]), day(2, [n[1], n[2]], start="06:00")])


# wind -------------------------------------------------------------------------------
@scenario("wind-open", "yellow", "wind_dust")
def _(c):
    n = chain(c, (40, "asphalt"), (33, "gravel", "open_terrain"))
    return base([day(1, [n[0], n[2]])], weather=weather(gust=19.4))


@scenario("wind-exactly-15", "green")
def _(c):
    n = chain(c, (40, "asphalt"), (33, "gravel", "open_terrain"))
    return base([day(1, [n[0], n[2]])], weather=weather(gust=15.0))


@scenario("wind-two-open-edges", "yellow", "wind_dust")
def _(c):
    n = chain(c, (40, "gravel", "open_terrain"), (12, "asphalt"), (33, "gravel", "open_terrain"))
    return base([day(1, [n[0], n[3]])], weather=weather(gust=17))


# cliff ------------------------------------------------------------------------------
def parking(c, node, number, distance, pid):
    index = c.nodes.index(node)
    return {"id": f"{c.prefix}-{pid}", "node": node, "day": number, "kind": "camp",
            "coordinates": c.coords(index), "cliff_distance_m": distance}


@scenario("cliff-12m", "yellow", "cliff_camp")
def _(c):
    n = chain(c, (130, "asphalt"), (25, "dirt"))
    return base([day(1, [n[0], n[2]])], parkings=[parking(c, n[2], 1, 12, "camp-edge")])


@scenario("cliff-30m-and-80m", "green")
def _(c):
    n = chain(c, (130, "asphalt"), (25, "dirt"))
    return base([day(1, [n[0], n[1]]), day(2, [n[1], n[2]])],
                parkings=[parking(c, n[1], 1, 30, "camp-a"), parking(c, n[2], 2, 80, "camp-b")])


@scenario("cliff-second-camp", "yellow", "cliff_camp")
def _(c):
    n = chain(c, (130, "asphalt"), (25, "dirt"))
    return base([day(1, [n[0], n[1]]), day(2, [n[1], n[2]])],
                parkings=[parking(c, n[1], 1, 45, "camp-a"), parking(c, n[2], 2, 29.5, "camp-b")])


# permit + sacred ----------------------------------------------------------------------
@scenario("permit-zone", "yellow", "permit_required")
def _(c):
    n = chain(c, (90, "asphalt"), (14, "dirt", "restricted"), (6, "dirt", "restricted"))
    zone = {"id": f"{c.prefix}-zone", "edges": [c.edge_id(2), c.edge_id(3)]}
    return base([day(1, [n[0], n[3]])], permit_zones=[zone])


@scenario("sacred-only", "green", "sacred_site_rules")
def _(c):
    n = chain(c, (150, "asphalt"), (45, "gravel"))
    return base([day(1, [n[0], n[2]])], sacred_points=[{"node": n[2]}])


@scenario("sacred-two-sites", "green", "sacred_site_rules")
def _(c):
    n = chain(c, (150, "asphalt"), (45, "gravel"))
    return base([day(1, [n[0], n[1], n[2]])], sacred_points=[{"node": n[1]}, {"node": n[2]}])


@scenario("sacred-off-route", "green")
def _(c):
    n = chain(c, (150, "asphalt"))
    c.nodes.append(f"{c.prefix}-SHRINE")
    c.link(1, 2, 20, "dirt")
    return base([day(1, [n[0], n[1]])], sacred_points=[{"node": f"{c.prefix}-SHRINE"}])


@scenario("sacred-plus-permit", "yellow", "sacred_site_rules permit_required")
def _(c):
    n = chain(c, (75, "asphalt"), (18, "dirt", "restricted"))
    return base([day(1, [n[0], n[2]])], sacred_points=[{"node": n[2]}],
                permit_zones=[{"id": f"{c.prefix}-zone", "edges": [c.edge_id(2)]}])


# routing ---------------------------------------------------------------------------
@scenario("route-picks-shorter-unsafe", "red", "sor_wet")
def _(c):
    n = chain(c, (55, "asphalt"), (20, "asphalt"))
    c.link(0, 2, 61, "dirt", "sor")  # 61 km < 75 km: the shortest path crosses the sor
    return base([day(1, [n[0], n[2]])], weather=weather(rain=8))


@scenario("route-tie-ordinal", "red", "sor_wet")
def _(c):
    c.add(30, "gravel")
    c.add(20, "gravel")
    # edge numbers e1,e2 (safe); e3 is a one-edge tie of 50.0 km: "e1" < "e3" keeps e1,e2
    # while the sor sits on e2, so picking e3 loses the factor.
    c.features[-1]["properties"]["sor"] = True
    c.link(0, 2, 50, "asphalt")
    return base([day(1, [c.nodes[0], c.nodes[2]])], weather=weather(rain=8))


@scenario("route-via-mandatory-point", "red", "vehicle_mismatch")
def _(c):
    c.add(30, "asphalt")
    c.add(40, "dirt", "requires_4wd")
    c.link(0, 2, 45, "asphalt")  # shorter direct edge, but N1 is mandatory
    return base([day(1, [c.nodes[0], c.nodes[1], c.nodes[2]])], vehicle=car(drive="RWD"))


# combined ---------------------------------------------------------------------------
@scenario("bozzhyra-style-weekend", "red",
          "fuel_gap no_coverage_long single_vehicle_offroad after_sunset wind_dust cliff_camp long_drive")
def _(c):
    n = chain(c, (150, "asphalt"), (90, "gravel", "no_coverage"),
              (55, "offroad", "offroad", "no_coverage", "open_terrain"))
    return base([day(1, [n[0], n[3]], start="10:00")],  # 150 + 135 + 220 = 505 min
                vehicle=car(full=450, fraction=0.7), vehicles=1,
                weather=weather(gust=18), parkings=[parking(c, n[3], 1, 15, "rim")])


@scenario("pilgrimage-day-trip", "yellow", "no_coverage_long sacred_site_rules long_drive after_sunset")
def _(c):
    n = chain(c, (150, "asphalt"), (125, "gravel", "no_coverage"))
    c.link(2, 1, 125, "gravel", "no_coverage")
    c.link(1, 0, 150, "asphalt")
    return base([day(1, [n[0], n[2], n[0]], start="08:00", stops=[(n[2], 120)])],
                sacred_points=[{"node": n[2]}])


@scenario("summer-two-hazards", "yellow", "heat_water wind_dust")
def _(c):
    n = chain(c, (70, "asphalt"), (45, "gravel", "open_terrain"))
    return base([day(1, [n[0], n[2]])], weather=weather(temp=43, gust=16), water_l=12)


# ---------------------------------------------------------------- missing data
@scenario("missing-water", "insufficient_data")
def _(c):
    n = chain(c, (100, "asphalt"))
    trip = base([day(1, [n[0], n[1]])])
    del trip["water_l"]
    return trip


@scenario("missing-gust-day2", "insufficient_data", "sor_wet")
def _(c):
    n = chain(c, (40, "dirt", "sor"), (30, "dirt"))
    per_day = [{"day": 1, **weather(rain=9)}, {"day": 2, "temp_c": 12, "rain_72h_mm": 0}]
    return base([day(1, [n[0], n[1]]), day(2, [n[1], n[2]])], weather=per_day)


@scenario("missing-fuel-fraction", "insufficient_data")
def _(c):
    n = chain(c, (100, "asphalt"))
    trip = base([day(1, [n[0], n[1]])])
    trip["vehicle"]["fuel_fraction"] = None
    return trip


# ---------------------------------------------------------------- mixed random trips
def mixed(c: Component, rng: random.Random) -> dict:
    surfaces = ["asphalt"] * 4 + ["gravel"] * 3 + ["dirt"] * 2 + ["offroad"]
    day_count = rng.choice([1, 1, 2, 2, 3])
    days, parkings, stations, sacred = [], [], [], []
    hazard = {name: rng.random() < p for name, p in
              [("sor", .35), ("wind", .35), ("heat", .2), ("fwd", .2), ("one", .4), ("tank", .35)]}
    previous = c.nodes[0]
    zone_edges: list[str] = []
    for number in range(1, day_count + 1):
        points = [previous]
        for _ in range(rng.choice([1, 1, 2])):
            for _ in range(rng.choice([1, 2, 2, 3])):
                surface = rng.choice(surfaces)
                flags = []
                if surface == "offroad":
                    flags.append("offroad")
                    if rng.random() < .5:
                        flags.append("requires_4wd")
                if surface != "asphalt" and rng.random() < .45:
                    flags.append("no_coverage")
                if surface in ("dirt", "offroad") and rng.random() < .3:
                    flags.append("sor")
                if rng.random() < .3:
                    flags.append("open_terrain")
                limit = {"asphalt": 95, "gravel": 70, "dirt": 50, "offroad": 30}[surface]
                km = round(rng.uniform(4, limit), 1)
                node = c.add(km, surface, *flags)
                number_of_edge = c.count
                if rng.random() < .08:
                    zone_edges.append(c.edge_id(number_of_edge))
                    c.features[-1]["properties"]["restricted"] = True
                if rng.random() < .15:  # longer decoy that must not be chosen
                    index = len(c.nodes) - 1
                    c.link(index - 1, index, round(km + rng.choice([0.1, 0.5, 7]), 1), "offroad",
                           "offroad", "no_coverage", "sor", "open_terrain", "requires_4wd")
                if rng.random() < .1:
                    stations.append({"node": node, "available": rng.random() < .85})
            points.append(c.nodes[-1])
            if rng.random() < .18:
                sacred.append({"node": c.nodes[-1]})
        previous = c.nodes[-1]
        stops = [(rng.choice(points[:-1]), rng.choice([15, 30, 60, 90]))] if rng.random() < .5 else []
        start = rng.choice(["06:00", "07:30", "09:00", "11:00", "13:30"])
        days.append(day(number, points, start=start, stops=stops))
        if rng.random() < .3:
            distance = rng.choice([8, 22, 28.5, 31, 60, 150])
            parkings.append(parking(c, previous, number, distance, f"p{number}"))
    full = rng.choice([450, 600, 750, 900])
    fraction = rng.choice([0.35, 0.5]) if hazard["tank"] else rng.choice([0.75, 1.0])
    trip = base(days, vehicle=car("2WD" if hazard["fwd"] else "4WD", full, fraction),
                vehicles=1 if hazard["one"] else rng.choice([2, 3]),
                people=rng.choice([2, 3, 4, 6]),
                weather=weather(temp=rng.choice([39.5, 42]) if hazard["heat"] else rng.choice([9, 18, 31]),
                                gust=rng.choice([16.5, 21]) if hazard["wind"] else rng.choice([4, 9, 14]),
                                rain=rng.choice([6.5, 14]) if hazard["sor"] else rng.choice([0, 1.5, 4.5])))
    per_day = trip["people"] * day_count
    trip["water_l"] = round(per_day * (rng.choice([2.5, 4]) if hazard["heat"] else rng.choice([6, 8])), 1)
    if parkings:
        trip["parkings"] = parkings
    if stations:
        trip["fuel_stations"] = stations
    if sacred:
        trip["sacred_points"] = sacred
    if zone_edges:
        trip["permit_zones"] = [{"id": f"{c.prefix}-zone", "edges": zone_edges}]
    return drop_open_questions(trip)


def drop_open_questions(trip: dict) -> dict:
    """Keeps out of the gold two cases the ТЗ does not settle (post-processing, so the
    random stream is unaffected): a stop at the day's start node, and a sacred point on
    a node where one day ends and the next begins."""
    for item in trip["days"]:
        item["stops"] = [s for s in item["stops"] if s["node"] != item["nodes"][0]]
    if "sacred_points" in trip:
        shared = {d["nodes"][-1] for d in trip["days"][:-1]}
        trip["sacred_points"] = [s for s in trip["sacred_points"] if s["node"] not in shared]
        if not trip["sacred_points"]:
            del trip["sacred_points"]
    return trip


def unambiguous(trip: dict, graph: Graph, result: dict) -> bool:
    """Rejects random trips whose gold label depends on an open interpretation or on
    sub-minute rounding: arrival within 2 minutes of a window edge, or a station /
    zone case the ТЗ does not settle."""
    start_node = trip["days"][0]["nodes"][0]
    if any(s["node"] == start_node for s in trip.get("fuel_stations", [])):
        return False
    windows = {(d["day"], w["node"]): w for d in trip["days"] for w in d.get("night_windows", [])}
    for arrival in result["arrivals"]:
        item = windows.get((arrival["day"], arrival["node"]))
        if item:
            moment = datetime.fromisoformat(arrival["arrive_at"])
            for edge_name in ("sunset_at", "next_sunrise_at"):
                if abs((moment - datetime.fromisoformat(item[edge_name])).total_seconds()) < 120:
                    return False
            if moment > datetime.fromisoformat(item["next_sunrise_at"]):
                return False
    zones = {}
    for factor in result["factors"]:
        if factor["code"] == "permit_required":
            zones.setdefault(factor["segment"], set()).add(factor["day"])
    return all(len(days) == 1 for days in zones.values())


def build(mixed_count: int = 40):
    """Returns [(trip, component features, group)] in a deterministic order."""
    rng = random.Random(SEED)
    items = []
    for index, (name, make, level, codes) in enumerate(DESIGNED, 1):
        c = Component(f"S{index:02d}", 51.2 + (index % 9) * 0.4, 43.2 + (index % 5) * 0.2)
        trip = {"trip_id": f"SYN-{index:02d}-{name}", **make(c)}
        graph = Graph.from_geojson(json.loads(json.dumps({"features": c.features}),
                                              parse_float=Decimal))
        result = assess(json.loads(json.dumps(trip), parse_float=Decimal), graph)
        got = {f["code"] for f in result["factors"]}
        if result["risk"] != level or got != codes:
            raise SystemExit(f"{trip['trip_id']}: intended {level} {sorted(codes)}, "
                             f"oracle says {result['risk']} {sorted(got)} {result['missing_fields']}")
        items.append((trip, c.features, "designed"))
    made, attempt = 0, 0
    while made < mixed_count:
        attempt += 1
        c = Component(f"M{made + 1:02d}", 51.3 + rng.random() * 3, 43.0 + rng.random())
        trip = {"trip_id": f"MIX-{made + 1:02d}", **mixed(c, rng)}
        graph = Graph.from_geojson(json.loads(json.dumps({"features": c.features}),
                                              parse_float=Decimal))
        result = assess(json.loads(json.dumps(trip), parse_float=Decimal), graph)
        if result["risk"] != "insufficient_data" and unambiguous(trip, graph, result):
            items.append((trip, c.features, "mixed"))
            made += 1
        if attempt > 2000:
            raise SystemExit("could not generate enough unambiguous trips")
    return items


if __name__ == "__main__":
    items = build()
    print(len(items), "synthetic trips")
