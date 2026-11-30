from collections import Counter, defaultdict, namedtuple

from shapely.geometry import LineString, Point

from geo_common import GEOD, OSM_SOURCE, evidence, parts

MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}
HIGHWAYS = MAIN | {f"{kind}_link" for kind in MAIN} | {
    "unclassified", "residential", "living_street", "track", "service", "road",
}
ACCESS_KEYS = ("motorcar", "motor_vehicle", "vehicle", "access")
DIRECTION_KEYS = ("oneway:motorcar", "oneway:motor_vehicle", "oneway:vehicle", "oneway")
NONPUBLIC_SERVICE = {
    "driveway", "parking_aisle", "drive-through", "drive_through",
    "emergency_access", "alley",
}
PUBLIC_VALUES = {"yes", "permissive", "designated", "official"}
CONTROLLED_BARRIERS = {
    "block", "bollard", "bus_trap", "chain", "cycle_barrier", "debris", "fence",
    "gate", "jersey_barrier", "kissing_gate", "lift_gate", "log", "motorcycle_barrier",
    "rope", "sliding_gate", "sump_buster", "swing_gate", "tank_trap", "wall",
}
PAVED = {"asphalt", "paved", "concrete", "concrete:lanes", "concrete:plates",
         "paving_stones", "sett", "cobblestone", "chipseal"}
GRAVEL = {"gravel", "fine_gravel", "compacted", "pebblestone"}
DIRT = {"ground", "dirt", "earth", "dirt/sand", "clay"}
ROUGH = {"sand", "mud", "rock", "grass"}
ROUGH_SMOOTHNESS = {"horrible", "very_horrible", "impassable"}
SPEEDS = {"asphalt": 60, "gravel": 40, "dirt": 30, "offroad": 15}
Road = namedtuple("Road", "ref points tags direction access")


def first_tag(tags, keys):
    for key in keys:
        if key in tags:
            return key, tags[key]
    return None, None


def conditional_access(tags):
    return any(
        f"{key}{direction}:conditional" in tags
        for key in ACCESS_KEYS for direction in ("", ":forward", ":backward")
    )


def road_access(tags):
    """Return the reason to reject a way, or its mapped/assumed access evidence."""
    highway = tags["highway"]
    if tags.get("area") == "yes" or tags.get("smoothness") == "impassable":
        return "nonlinear_or_impassable", None
    if conditional_access(tags):
        return "conditional_access", None
    if highway == "service" and tags.get("access") in {"private", "no"}:
        return "private_or_no_service", None
    key, value = first_tag(tags, ACCESS_KEYS)
    if value is not None and value not in PUBLIC_VALUES:
        return f"access={value}", None
    if highway == "service" and tags.get("service") in NONPUBLIC_SERVICE and value is None:
        return "service_subtype_without_public_access", None
    if highway == "road" and value is None:
        return "highway_road_without_public_access", None
    if value is None:
        return None, evidence("public", OSM_SOURCE, "highway classification with no mapped restriction", "low")
    return None, evidence("public", OSM_SOURCE, f"OSM {key}={value}", "high", "observed")


def road_direction(tags):
    if any(f"{key}:conditional" in tags for key in DIRECTION_KEYS):
        return None
    key, value = first_tag(tags, DIRECTION_KEYS)
    directions = {"yes": "forward", "true": "forward", "1": "forward", "-1": "reverse",
                  "no": "both", "false": "both", "0": "both"}
    if value is not None:
        if value not in directions:
            return None
        direction = evidence(directions[value], OSM_SOURCE, f"OSM {key}={value}", "high", "observed")
    elif tags["highway"] == "motorway" or tags.get("junction") in {"roundabout", "circular"}:
        direction = evidence("forward", OSM_SOURCE, "OSM motorway/roundabout implicit direction", "medium")
    else:
        direction = evidence("both", OSM_SOURCE, "no mapped oneway restriction", "medium")

    allowed = []
    for travel, suffix in (("forward", ":forward"), ("reverse", ":backward")):
        if direction["value"] not in {travel, "both"}:
            continue
        directional_key, directional_value = first_tag(tags, [f"{k}{suffix}" for k in ACCESS_KEYS])
        if directional_key is None or directional_value in PUBLIC_VALUES:
            allowed.append(travel)
    if not allowed:
        return None
    if direction["value"] == "both" and len(allowed) == 1:
        return evidence(allowed[0], OSM_SOURCE, "OSM directional vehicle access tags", "high", "observed")
    return direction


def blocks_motor_vehicles(tags):
    if tags.get("locked") == "yes" or conditional_access(tags):
        return True
    _, access = first_tag(tags, ACCESS_KEYS)
    if access is not None:
        return access not in PUBLIC_VALUES
    return tags.get("barrier") in CONTROLLED_BARRIERS


def surface_class(tags):
    surface = tags.get("surface")
    highway = tags["highway"]
    track = tags.get("tracktype")
    smoothness = tags.get("smoothness")
    if surface == "asphalt":
        return "osm_surface", evidence("asphalt", OSM_SOURCE, "OSM surface=asphalt", "high", "observed")
    for values, kind in ((PAVED, "asphalt"), (GRAVEL, "gravel"), (DIRT, "dirt"), (ROUGH, "offroad")):
        if surface in values:
            return "osm_surface", evidence(kind, OSM_SOURCE, f"competition class from surface={surface}", "medium")
    if surface == "unpaved":
        kind = "gravel" if highway in {"tertiary", "unclassified"} else "dirt"
        return "osm_surface", evidence(kind, OSM_SOURCE, f"surface=unpaved with highway={highway}", "low")
    if smoothness in ROUGH_SMOOTHNESS:
        return "osm_smoothness", evidence("offroad", OSM_SOURCE, f"OSM smoothness={smoothness}", "medium")
    track_class = {"grade1": "gravel", "grade2": "gravel", "grade3": "dirt", "grade4": "dirt", "grade5": "offroad"}
    if track in track_class:
        return "osm_tracktype", evidence(track_class[track], OSM_SOURCE, f"OSM tracktype={track}", "medium")
    if surface is not None:
        return "unmapped", evidence(None, OSM_SOURCE, f"unmapped surface={surface}")
    base = highway.removesuffix("_link")
    if base == "road":
        return "unmapped", evidence(None, OSM_SOURCE, "no usable surface, tracktype or smoothness tags")
    kind = "dirt"
    if base in MAIN - {"tertiary"} or base in {"residential", "living_street"}:
        kind = "asphalt"
    elif base == "tertiary":
        kind = "gravel"
    confidence = "medium" if base in MAIN - {"tertiary"} else "low"
    return "highway_default", evidence(kind, OSM_SOURCE, f"no surface tag; default for highway={highway}", confidence)


def vehicle_attributes(tags):
    requirement = tags.get("4wd_only")
    if requirement in {"yes", "no"}:
        four_wd = evidence(requirement == "yes", OSM_SOURCE, f"OSM 4wd_only={requirement}", "high", "observed")
    else:
        four_wd = evidence(None, OSM_SOURCE, "no explicit supported 4wd_only tag")
    clearance = tags.get("high_clearance")
    if clearance in {"yes", "no"}:
        high = evidence(clearance == "yes", OSM_SOURCE, f"OSM high_clearance={clearance}", "high", "observed")
    elif tags.get("tracktype") in {"grade4", "grade5"} or tags.get("smoothness") in ROUGH_SMOOTHNESS | {"very_bad"}:
        high = evidence(True, OSM_SOURCE, "rough tracktype/smoothness implies potential clearance needs", "low")
    else:
        high = evidence(None, OSM_SOURCE, "no clearance tag or diagnostic tracktype/smoothness")
    return four_wd, high


def network_chunks(roads, blocked_nodes):
    occurrences = Counter(ref for road in roads for ref, _ in road.points)
    for road in roads:
        points = road.points
        breaks = [0]
        breaks.extend(
            pos for pos, (ref, _) in enumerate(points[1:-1], 1)
            if occurrences[ref] > 1 or ref in blocked_nodes
        )
        breaks.append(len(points) - 1)
        for i, (start, stop) in enumerate(zip(breaks, breaks[1:])):
            yield road, i, points[start:stop + 1]


def rounded(coord):
    return tuple(round(float(x), 9) for x in coord)


def boundary_node(a, b, coordinate):
    ids = sorted((a, b))
    lon, lat = coordinate
    return f"b{ids[0]}_{ids[1]}_{lon:.9f}_{lat:.9f}"


def clipped_chunks(points, region):
    # A pair is clipped independently so intersections along self-crossing ways
    # keep their OSM order, and a recovered boundary node belongs to the source pair.
    coords = [p for _, p in points]
    if region.covers(LineString(coords)):
        yield str(points[0][0]), str(points[-1][0]), coords
        return

    run = []
    for (a, p), (b, q) in zip(points, points[1:]):
        if p == q:
            if run and run[-1][0] == str(a):
                run.append((str(b), q))
            continue
        pair = LineString((p, q))
        intervals = []
        for piece in parts(region.intersection(pair), "LineString"):
            ends = [rounded(c) for c in (piece.coords[0], piece.coords[-1])]
            ends.sort(key=lambda c: pair.project(Point(c)))
            if ends[0] == ends[1]:
                continue
            nodes = [(str(a) if c == p else str(b) if c == q else boundary_node(a, b, c), c) for c in ends]
            intervals.append((pair.project(Point(ends[0])), nodes))
        for _, nodes in sorted(intervals):
            if run and run[-1] == nodes[0]:
                run.append(nodes[1])
            else:
                if run:
                    yield run[0][0], run[-1][0], [coord for _, coord in run]
                run = nodes
        if run and run[-1][0] != str(b):
            yield run[0][0], run[-1][0], [coord for _, coord in run]
            run = []
    if run:
        yield run[0][0], run[-1][0], [coord for _, coord in run]


class NetworkStats:
    def __init__(self):
        self.parent = {}
        self.edges = Counter()
        self.length = Counter()

    def root(self, node):
        self.parent.setdefault(node, node)
        while self.parent[node] != node:
            self.parent[node] = self.parent[self.parent[node]]
            node = self.parent[node]
        return node

    def add(self, start, end, highway, km):
        self.parent[self.root(start)] = self.root(end)
        self.edges[highway] += 1
        self.length[highway] += km

    def report(self):
        components = Counter(self.root(n) for n in self.parent)
        return {
            "nodes": len(self.parent),
            "directed_edges": self.edges.total(),
            "weak_components": len(components),
            "largest_weak_component_nodes": max(components.values(), default=0),
            "largest_weak_components": sorted(components.values(), reverse=True)[:10],
            "directed_edges_by_highway": dict(self.edges),
            "directed_km_by_highway": {k: round(v, 3) for k, v in self.length.items()},
        }


def road_features(roads, blocked_nodes, region, layer_attributes, stats, excluded):
    emitted = defaultdict(int)
    for road, ordinal, points in network_chunks(roads, blocked_nodes):
        for start, end, coords in clipped_chunks(points, region):
            length = round(GEOD.line_length(*zip(*coords)) / 1000, 6)
            if length <= 0:
                continue
            index = emitted[road.ref]
            emitted[road.ref] += 1
            if start in blocked_nodes:
                start = f"g{start}_{road.ref}_{ordinal}_a"
            if end in blocked_nodes:
                end = f"g{end}_{road.ref}_{ordinal}_b"
            layer_fields, layer_evidence = layer_attributes(LineString(coords))
            if road.tags["highway"] == "service" and layer_fields["restricted"]:
                excluded["service_inside_restricted_zone_fragments"] += 1
                continue
            yield from directed_features(road, index, start, end, coords, length, layer_fields, layer_evidence, stats)


def directed_features(road, index, start, end, coords, length, layer_fields, layer_evidence, stats):
    surface_src, surface = surface_class(road.tags)
    four_wd, clearance = vehicle_attributes(road.tags)
    offroad = None if surface["value"] is None else surface["value"] == "offroad"
    speed = SPEEDS.get(surface["value"])
    properties = {
        "osm_way_id": road.ref, "highway": road.tags["highway"], "length_km": length,
        "surface": surface["value"], "surface_src": surface_src, "surface_conf": surface["confidence"],
        "offroad": offroad is True, "requires_4wd": four_wd["value"] is True,
        "high_clearance": clearance["value"], "assumed_speed_kmh": speed,
        **layer_fields,
        "provenance": {
            "length_km": evidence(length, OSM_SOURCE, "WGS84 length of clipped OSM polyline", "high"),
            "direction": road.direction, "access": road.access, "surface": surface,
            "offroad": evidence(offroad, OSM_SOURCE, "competition surface class", surface["confidence"]),
            "requires_4wd": four_wd, "high_clearance": clearance,
            "assumed_speed_kmh": evidence(speed, "SafeTrip Mangystau §4.2", "competition speed by surface class", surface["confidence"]),
            **layer_evidence,
        },
    }
    directions = (("f", start, end, coords, "forward"), ("r", end, start, list(reversed(coords)), "reverse"))
    for suffix, origin, target, positions, travel in directions:
        if road.direction["value"] in {travel, "both"}:
            edge_id = f"{road.ref}_{index}_{suffix}"
            stats.add(origin, target, road.tags["highway"], length)
            yield {
                "type": "Feature", "id": edge_id,
                "geometry": {"type": "LineString", "coordinates": positions},
                "properties": {**properties, "id": edge_id, "from": origin, "to": target},
            }
