"""Reference implementation of ТЗ §4 trip assessment, written from the ТЗ and
docs/requirements.md only (independent of packages/core).

Missing-data policy (ADR-005, literal): any missing mandatory value -> insufficient_data
plus missing_fields; factors that are proven anyway are still listed.
Mandatory values are those present in the ТЗ T-001 input. For the collections that the
T-001 JSON does not contain (fuel stations, camps, permit zones, sacred sites, point
types) an absent key means "none" and an explicit null means "missing" (QA finding F-01).
"""
from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from fractions import Fraction

from .graph import Edge, Graph
from .sun import UTC5, is_night

# DEF-11 + contract FOUR_WD_VALUES / TWO_WD_VALUES
FOUR_WD = {"4wd", "awd", "4x4", "full", "полный", "4х4"}
NOT_FOUR_WD = {"2wd", "fwd", "rwd", "4x2", "передний", "задний"}
NIGHT_TYPES = {"overnight", "settlement", "camp"}  # DEF-04
# A trip that ends at a place marked only as one of these kinds does not end at an overnight stop or a settlement.
OTHER_PLACE_TYPES = {"sacred", "fuel", "sight"}
# Centre of the region's bounding box; sunset there stands in for a node without coordinates (core model/night.ts).
MANGYSTAU_REFERENCE = (53.276, 43.883)


def regional_reference(coords: dict) -> tuple[float, float]:
    """Mean of the graph's node coordinates, else the region's centre (lon, lat)."""
    if not coords:
        return MANGYSTAU_REFERENCE
    return (sum(c[0] for c in coords.values()) / len(coords), sum(c[1] for c in coords.values()) / len(coords))
RED_ALONE = {"fuel_gap", "sor_wet", "vehicle_mismatch"}  # ТЗ §4.6
FACTOR_CODES = (
    "fuel_gap", "no_coverage_long", "sor_wet", "after_sunset", "heat_water",
    "single_vehicle_offroad", "vehicle_mismatch", "long_drive", "wind_dust", "cliff_camp",
    "permit_required", "sacred_site_rules",
)
WEATHER_FIELDS = ("temp_c", "gust_m_s", "rain_72h_mm")


def num(value) -> Fraction | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return Fraction(Decimal(str(value)))
    except (InvalidOperation, ValueError):
        return None


def parse_time(value) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else None


def shown(value: Fraction, digits: int = 1) -> float | int:
    """§4.4: rounding happens only at output."""
    scaled = value * 10 ** digits
    whole = int(scaled + Fraction(1, 2))
    result = whole / 10 ** digits
    return int(result) if result == int(result) else result


class Result:
    def __init__(self, trip_id):
        self.trip_id = trip_id
        self.factors: dict[tuple[str, str, int], dict] = {}
        self.missing: list[str] = []
        self.warnings: list[str] = []
        self.segments: list[dict] = []
        self.arrivals: list[dict] = []

    def add(self, code: str, location: str, day: int, **evidence):
        self.factors.setdefault((code, str(location), int(day)), evidence)  # §4.7 dedup

    def need(self, name: str):
        if name not in self.missing:
            self.missing.append(name)

    def level(self) -> str:
        if self.missing:
            return "insufficient_data"
        codes = {key[0] for key in self.factors}
        if codes & RED_ALONE or {"no_coverage_long", "single_vehicle_offroad"} <= codes:
            return "red"
        return "yellow" if codes - {"sacred_site_rules"} else "green"

    def to_dict(self) -> dict:
        return {
            "trip_id": self.trip_id,
            "risk": self.level(),
            "segments": self.segments,
            "factors": [{"code": c, "segment": loc, "day": d, "evidence": ev}
                        for (c, loc, d), ev in self.factors.items()],
            "missing_fields": self.missing,
            "arrivals": self.arrivals,
            "warnings": self.warnings,
        }


class Weather:
    """DEF-12 / contract TripWeather: per field, edge -> segment -> day -> trip."""

    def __init__(self, raw, days: list):
        self.trip: dict = {}
        self.day_values: dict[int, list[dict]] = {}
        self.overrides: list[tuple[int | None, dict]] = []
        if isinstance(raw, list):
            for item in raw:
                self._day(item.get("day"), item)
        elif isinstance(raw, dict):
            self.trip = dict(raw)
            self._segments(None, raw)
            for item in raw.get("days") or []:
                self._day(item.get("day"), item)
        for index, day in enumerate(days):
            if isinstance(day, dict) and isinstance(day.get("weather"), dict):
                self._day(day.get("day", index + 1), day["weather"])

    def _day(self, number, item: dict):
        if number is None:
            self.trip = {**self.trip, **item}
        else:
            self.day_values.setdefault(int(number), []).append(item)
        self._segments(None if number is None else int(number), item)

    def _segments(self, number, item: dict):
        for override in item.get("segments") or []:
            self.overrides.append((number, override))

    def lookup(self, field: str, day: int, leg: str, edge: str) -> tuple[Fraction | None, str]:
        ordered = sorted((o for o in self.overrides if o[0] in (day, None)),
                         key=lambda o: o[0] is None)  # day-specific before trip-wide
        for level in ("edge", "leg"):
            for _, override in ordered:
                if level == "edge":
                    hit = "edge" in override and str(override["edge"]) == edge
                else:
                    name = override.get("segment") or f"{override.get('from')}-{override.get('to')}"
                    hit = "edge" not in override and name == leg
                if hit and field in override:
                    return num(override[field]), level
        for item in self.day_values.get(day, []):
            if field in item:
                return num(item[field]), "day"
        return num(self.trip.get(field)), "trip"


def collection(trip: dict, days: list, names: tuple[str, ...], result: Result) -> list[tuple[dict, int | None]]:
    """Optional list given at trip level and/or inside days. Returns (item, day)."""
    items: list[tuple[dict, int | None]] = []
    scopes = [(trip, None)] + [(d, i + 1) for i, d in enumerate(days) if isinstance(d, dict)]
    for scope, index in scopes:
        for name in names:
            if name not in scope:
                continue
            value = scope[name]
            if not isinstance(value, list):
                result.need(names[0])
                continue
            day_number = scope.get("day", index) if index is not None else None
            for item in value:
                if not isinstance(item, dict):
                    item = {"node": str(item)}
                items.append((item, item.get("day", day_number)))
    return items


def node_types(trip: dict, day: dict) -> dict[str, str]:
    types: dict[str, str] = {}
    for scope in (trip, day):
        for node, kind in (scope.get("point_types") or {}).items():
            types[str(node)] = str(kind)
        objects = [n for n in scope.get("nodes") or [] if isinstance(n, dict)]
        for point in list(scope.get("points") or []) + objects:
            if point.get("type") is not None:
                types[str(point.get("node", point.get("id")))] = str(point["type"])
    return types


def node_id(value) -> str:
    return str(value.get("node", value.get("id"))) if isinstance(value, dict) else str(value)


def assess(trip: dict, graph: Graph) -> dict:
    trip_id = trip.get("trip_id")
    r = Result(trip_id)
    if trip_id is None:
        r.need("trip_id")

    days = trip.get("days")
    if not isinstance(days, list) or not days:
        r.need("days")
        days = []

    vehicle = trip.get("vehicle") if isinstance(trip.get("vehicle"), dict) else {}
    drive = vehicle.get("drive")
    four_wd = None
    if isinstance(drive, str) and drive.strip().lower() in FOUR_WD:
        four_wd = True
    elif isinstance(drive, str) and drive.strip().lower() in NOT_FOUR_WD:
        four_wd = False
    else:
        r.need("vehicle.drive")
    full_range = num(vehicle.get("full_range_km"))
    if full_range is None:
        r.need("vehicle.full_range_km")
    fraction = num(vehicle.get("fuel_fraction"))
    if fraction is None or not 0 <= fraction <= 1:
        fraction = None
        r.need("vehicle.fuel_fraction")

    vehicles = num(trip.get("vehicles"))
    if vehicles is None or vehicles < 1:
        vehicles = None
        r.need("vehicles")
    people = num(trip.get("people"))
    if people is None or people < 1:
        people = None
        r.need("people")
    water = num(trip.get("water_l"))
    if water is None or water < 0:
        water = None
        r.need("water_l")

    if trip.get("weather") is None:
        r.need("weather")
    weather = Weather(trip.get("weather"), days)

    water_per_day = None
    if water is not None and people is not None and days:
        water_per_day = water / people / len(days)  # §4.3

    stations: set[str] = set()
    for item, _ in collection(trip, days, ("fuel_stations",), r):
        if item.get("available", True) is False:
            continue
        if item.get("node") is None:
            r.need("fuel_stations.node")
        else:
            stations.add(str(item["node"]))

    zones = [item for item, _ in collection(trip, days, ("permit_zones",), r)]
    zone_edges: dict[str, str] = {}
    zone_nodes: dict[str, str] = {}
    for zone in zones:
        for edge_id in zone.get("edges") or []:
            zone_edges[str(edge_id)] = str(zone["id"])
        for member in zone.get("nodes") or []:
            zone_nodes[str(member)] = str(zone["id"])

    # ---- routes (§4.1) --------------------------------------------------------------
    routes: list[tuple[int, dict, list[tuple[str, list[Edge]]]]] = []
    broken = False
    for index, day in enumerate(days):
        day = day if isinstance(day, dict) else {}
        number = int(day.get("day", index + 1))
        nodes = day.get("nodes")
        legs: list[tuple[str, list[Edge]]] = []
        if not isinstance(nodes, list) or not nodes:
            r.need(f"days[{index}].nodes")
            broken = True
        else:
            nodes = [node_id(n) for n in nodes]
            for a, b in zip(nodes, nodes[1:]):
                path = graph.lex_shortest(a, b)
                if path is None:
                    r.need(f"route:{a}-{b}")
                    broken = True
                    continue
                legs.append((f"{a}-{b}", path))
        routes.append((number, day, legs))

    previous_end = None
    zone_inside: set[str] = set()
    run: list[tuple[Edge, int]] = []          # current no-coverage run (§4.3)
    tank = full_range * fraction if full_range is not None and fraction is not None else None
    fuel_known = tank is not None and not broken
    interval_start = None
    interval_km = Fraction(0)
    interval_day = None

    def close_run():
        if not run:
            return
        km = sum((e.length for e, _ in run), Fraction(0))
        times = [e.minutes for e, _ in run]
        minutes = None if None in times else sum(times, Fraction(0))
        if km > 100 or (minutes is not None and minutes > 120):
            r.add("no_coverage_long", f"{run[0][0].src}-{run[-1][0].dst}", run[-1][1],
                  distance_km=shown(km),
                  drive_min=None if minutes is None else shown(minutes, 0))
        run.clear()

    def close_interval(end_node):
        nonlocal interval_km
        if fuel_known and interval_km > Fraction(4, 5) * tank:  # strictly more than 80 %
            r.add("fuel_gap", f"{interval_start}-{end_node}", interval_day,
                  distance_km=shown(interval_km), available_range_km=shown(tank))
        interval_km = Fraction(0)

    last_node = None
    for index, (number, day, legs) in enumerate(routes):
        start = parse_time(day.get("start_at"))
        if start is None:
            r.need(f"days[{index}].start_at")
        stops: dict[str, Fraction] = {}
        raw_stops = day.get("stops")
        stops_known = isinstance(raw_stops, list)
        if not stops_known:
            r.need(f"days[{index}].stops")
        for stop in raw_stops if stops_known else []:
            stop = stop if isinstance(stop, dict) else {"node": stop}
            duration = num(stop.get("duration_min", stop.get("minutes")))
            if duration is None or stop.get("node") is None:
                r.need(f"days[{index}].stops")
                stops_known = False
            else:
                stops[str(stop["node"])] = stops.get(str(stop["node"]), 0) + duration

        windows: dict[str, list[tuple[datetime, datetime]]] = {}
        for window in day.get("night_windows") or []:
            sunset = parse_time(window.get("sunset_at"))
            sunrise = parse_time(window.get("next_sunrise_at"))
            if sunset and sunrise and window.get("node") is not None:
                windows.setdefault(str(window["node"]), []).append((sunset, sunrise))
        types = node_types(trip, day)

        day_nodes = day.get("nodes") if isinstance(day.get("nodes"), list) else []
        first_node = node_id(day_nodes[0]) if day_nodes else None
        if previous_end is not None and first_node is not None and first_node != previous_end:
            r.warnings.append(f"day {number} does not start where the previous day ended")
            close_run()

        elapsed: Fraction | None = Fraction(0) if stops_known else None
        driving: Fraction | None = Fraction(0)
        global_heat_done = False
        departed: set[str] = set()
        for leg_index, (leg_id, path) in enumerate(legs):
            leg_km = sum((e.length for e in path), Fraction(0))
            leg_minutes: Fraction | None = Fraction(0)
            leg_heat_local: Fraction | None = None
            leg_heat_global: Fraction | None = None
            for e in path:
                if interval_start is None:
                    interval_start = e.src
                    if e.src in stations and full_range is not None:
                        tank = full_range
                if e.src in stops and e.src not in departed and elapsed is not None:
                    elapsed += stops[e.src]
                departed.add(e.src)
                minutes = e.minutes
                if minutes is None:
                    r.need(f"graph.edge:{e.sid}.surface")
                    leg_minutes = driving = elapsed = None
                else:
                    leg_minutes = None if leg_minutes is None else leg_minutes + minutes
                    driving = None if driving is None else driving + minutes
                    elapsed = None if elapsed is None else elapsed + minutes

                values = {}
                for field in WEATHER_FIELDS:
                    values[field] = weather.lookup(field, number, leg_id, e.sid)
                    if values[field][0] is None:
                        r.need(f"weather.{field} (day {number}, {leg_id})")
                rain, _ = values["rain_72h_mm"]
                if e.sor and rain is not None and rain > 5:
                    r.add("sor_wet", e.sid, number, rain_72h_mm=shown(rain, 3))
                gust, _ = values["gust_m_s"]
                if e.open_terrain and gust is not None and gust > 15:
                    r.add("wind_dust", e.sid, number, gust_m_s=shown(gust, 3))
                temp, level = values["temp_c"]
                if temp is not None and temp > 38:
                    if level in ("edge", "leg"):
                        leg_heat_local = max(temp, leg_heat_local or temp)
                    else:
                        leg_heat_global = max(temp, leg_heat_global or temp)
                if vehicles == 1 and (e.offroad or e.surface == "offroad") and e.no_coverage:
                    r.add("single_vehicle_offroad", e.sid, number, vehicles=1)
                if e.requires_4wd and four_wd is False:
                    r.add("vehicle_mismatch", e.sid, number, drive=drive)

                # permit zones: counted on entry; a restricted edge without a listed zone
                # is its own zone
                inside = set()
                if e.sid in zone_edges:
                    inside.add(zone_edges[e.sid])
                elif e.dst in zone_nodes:
                    inside.add(zone_nodes[e.dst])
                elif e.restricted:
                    unmapped = [z for z in zones if not z.get("edges") and not z.get("nodes")]
                    inside.add(str(unmapped[0]["id"]) if len(unmapped) == 1 else e.sid)
                for zone_id in sorted(inside - zone_inside):
                    r.add("permit_required", zone_id, number, edge=e.sid)
                zone_inside = inside

                if e.no_coverage:
                    run.append((e, number))
                else:
                    close_run()

                interval_km += e.length
                interval_day = number
                last_node = e.dst
                if e.dst in stations:
                    close_interval(e.dst)
                    interval_start = e.dst
                    tank = full_range
                    fuel_known = full_range is not None and not broken

            r.segments.append({
                "id": leg_id, "day": number, "distance_km": shown(leg_km),
                "drive_min": None if leg_minutes is None else shown(leg_minutes, 0),
                "edge_ids": [e.sid for e in path]})

            if water_per_day is not None and water_per_day < 5:  # strictly less than 5 l
                heat = leg_heat_local
                if heat is None and leg_heat_global is not None and not global_heat_done:
                    heat = leg_heat_global  # DEF-09: first leg of the day
                if leg_heat_global is not None:
                    global_heat_done = True
                if heat is not None:
                    r.add("heat_water", leg_id, number, temp_c=shown(heat, 3),
                          water_l_per_person_day=shown(water_per_day, 3))

            # arrival at the mandatory point that ends this leg (§4.2, DEF-04)
            node = path[-1].dst if path else None
            if node is None:
                continue
            is_last = leg_index == len(legs) - 1
            trip_end = is_last and index == len(routes) - 1
            checked = (node in windows or types.get(node) in NIGHT_TYPES
                       or (is_last and not (trip_end and types.get(node) in OTHER_PLACE_TYPES)))
            arrival = None
            if start is not None and elapsed is not None:
                arrival = start + timedelta(seconds=float(elapsed * 60))
                r.arrivals.append({"node": node, "day": number,
                                   "arrive_at": arrival.astimezone(UTC5).isoformat(),
                                   "checked": checked})
            if not checked or arrival is None:
                continue
            # compare exact minutes, not the float timestamp
            if node in windows:
                for sunset, sunrise in windows[node]:
                    after = Fraction((sunset - start) // timedelta(microseconds=1), 60_000_000)
                    before = Fraction((sunrise - start) // timedelta(microseconds=1), 60_000_000)
                    if after < elapsed < before:
                        r.add("after_sunset", node, number,
                              arrive_at=arrival.astimezone(UTC5).isoformat(),
                              sunset_at=sunset.isoformat())
            else:
                # No input window: NOAA at the node, or at the regional stand-in point when it has no coordinates.
                lon, lat = graph.coords.get(node) or regional_reference(graph.coords)
                night = is_night(arrival, lat, lon)
                if night is None:
                    r.need(f"night_windows:{node}")
                elif night[0]:
                    r.add("after_sunset", node, number,
                          arrive_at=arrival.astimezone(UTC5).isoformat(),
                          sunset_at=night[2].isoformat(timespec="minutes"),
                          method="NOAA" if node in graph.coords else "NOAA (regional reference)")

        if driving is not None and driving > 480:
            r.add("long_drive", f"day-{number}", number, drive_min=shown(driving, 0))  # DEF-08
        if day_nodes:
            previous_end = node_id(day_nodes[-1])

    close_run()
    if last_node is not None and interval_km > 0:
        close_interval(last_node)

    # camps (§4.5): strictly closer than 30 m
    for position, (camp, number) in enumerate(collection(trip, days, ("parkings", "camps"), r)):
        distance = num(camp.get("cliff_distance_m"))
        camp_id = camp.get("id", camp.get("node"))
        if distance is None:
            r.need(f"parkings[{position}].cliff_distance_m")
        elif distance < 30:
            r.add("cliff_camp", camp_id, number or 1, cliff_distance_m=shown(distance, 3))

    # sacred sites listed in the input and visited by the route
    visited_by_day = {number: {e.src for _, p in legs for e in p} | {e.dst for _, p in legs for e in p}
                      for number, _, legs in routes}
    sacred = collection(trip, days, ("sacred_points", "sacred_sites", "sacred"), r)
    for index, (number, day, _) in enumerate(routes):
        for node, kind in node_types(trip, day).items():
            if kind == "sacred":
                sacred.append(({"node": node}, number))
    for site, number in sacred:
        site_node = str(site.get("node", site.get("id")))
        for day_number, nodes in visited_by_day.items():
            if site_node in nodes and (number is None or int(number) == day_number):
                r.add("sacred_site_rules", site.get("id", site_node), day_number, node=site_node)
                if number is None:
                    break

    return r.to_dict()
