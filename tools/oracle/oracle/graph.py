"""Road graph (ТЗ §5 geo/roads.geojson) and the §4.1 route: shortest by length,
ties broken by the lexicographically first sequence of edge IDs.

Lengths are exact decimals: they are scaled to integers, so no float comparison happens.
"""
from __future__ import annotations

import heapq
import json
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from pathlib import Path

SPEED_KMH = {"asphalt": 60, "gravel": 40, "dirt": 30, "offroad": 15}  # ТЗ §4.1 table
SURFACE_SYNONYMS = {
    "асфальт": "asphalt", "грейдер": "gravel", "грунт": "dirt", "бездорожье": "offroad",
}
FLAG_NAMES = ("offroad", "requires_4wd", "no_coverage", "sor", "open_terrain", "restricted")


@dataclass(frozen=True)
class Edge:
    id: object  # str or int, as given
    src: str
    dst: str
    length: Fraction  # km
    surface: str | None
    offroad: bool
    requires_4wd: bool
    no_coverage: bool
    sor: bool
    open_terrain: bool
    restricted: bool

    @property
    def sid(self) -> str:
        return str(self.id)

    @property
    def minutes(self) -> Fraction | None:
        """ТЗ §4.2: 60 * length / speed."""
        if self.surface is None:
            return None
        return Fraction(60) * self.length / SPEED_KMH[self.surface]


class GraphError(ValueError):
    pass


def _first(props: dict, *names: str):
    for name in names:
        if name in props and props[name] is not None:
            return props[name]
    return None


def _flag(value) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in ("true", "yes", "1")
    return bool(value)


class Graph:
    def __init__(self, edges: list[Edge], coords: dict[str, tuple[float, float]]):
        self.edges = edges
        self.coords = coords
        self.by_id: dict[str, Edge] = {}
        for e in edges:
            if e.sid in self.by_id:
                raise GraphError(f"duplicate edge id {e.sid}")
            self.by_id[e.sid] = e
        # ADR-003: numeric order only if every ID is a JSON number, else code-point order.
        numeric = all(isinstance(e.id, (int, Decimal)) for e in edges)
        ordered = sorted(edges, key=(lambda e: e.id) if numeric else (lambda e: e.sid))
        self.rank = {e.sid: i for i, e in enumerate(ordered)}
        denominator = 1
        for e in edges:
            d = e.length.denominator
            if denominator % d:
                from math import lcm
                denominator = lcm(denominator, d)
        self.weight = {e.sid: int(e.length * denominator) for e in edges}
        self.out: dict[str, list[Edge]] = {}
        self.into: dict[str, list[Edge]] = {}
        self.nodes: set[str] = set()
        for e in ordered:
            self.out.setdefault(e.src, []).append(e)
            self.into.setdefault(e.dst, []).append(e)
            self.nodes.update((e.src, e.dst))

    @classmethod
    def from_geojson(cls, data: dict) -> "Graph":
        edges: list[Edge] = []
        coords: dict[str, tuple[float, float]] = {}
        for feature in data.get("features", []):
            props = dict(feature.get("properties") or {})
            geometry = feature.get("geometry") or {}
            eid = _first(props, "id", "edge_id")
            if eid is None:
                eid = feature.get("id")
            src = _first(props, "from", "from_node", "start_node", "source", "u")
            dst = _first(props, "to", "to_node", "end_node", "target", "v")
            length = _first(props, "length_km", "len_km")
            if eid is None or src is None or dst is None or length is None:
                continue  # unusable edge: no id / endpoints / length
            surface = _first(props, "surface")
            if isinstance(surface, str):
                surface = SURFACE_SYNONYMS.get(surface.lower(), surface.lower())
            if surface not in SPEED_KMH:
                surface = None
            length = Fraction(Decimal(str(length)))
            if length < 0:
                continue
            edges.append(Edge(eid, str(src), str(dst), length, surface,
                              *[_flag(props.get(n, False)) for n in FLAG_NAMES]))
            line = geometry.get("coordinates")
            if geometry.get("type") == "LineString" and line:
                coords.setdefault(str(src), (float(line[0][0]), float(line[0][1])))
                coords.setdefault(str(dst), (float(line[-1][0]), float(line[-1][1])))
        return cls(edges, coords)

    @classmethod
    def load(cls, path: str | Path) -> "Graph":
        with open(path, encoding="utf-8") as fh:
            return cls.from_geojson(json.load(fh, parse_float=Decimal))

    def distances_to(self, target: str, stop_at: str | None = None) -> dict[str, int]:
        """Reverse Dijkstra: scaled distance from every settled node to `target`."""
        done: dict[str, int] = {}
        best = {target: 0}
        heap = [(0, target)]
        while heap:
            d, node = heapq.heappop(heap)
            if node in done:
                continue
            done[node] = d
            if node == stop_at:
                break
            for e in self.into.get(node, ()):
                nd = d + self.weight[e.sid]
                if e.src not in done and nd < best.get(e.src, nd + 1):
                    best[e.src] = nd
                    heapq.heappush(heap, (nd, e.src))
        if stop_at is not None and stop_at in done:
            # finish all nodes at the same distance so every tight edge is known
            limit = done[stop_at]
            while heap and heap[0][0] <= limit:
                d, node = heapq.heappop(heap)
                if node in done:
                    continue
                done[node] = d
                for e in self.into.get(node, ()):
                    nd = d + self.weight[e.sid]
                    if e.src not in done and nd < best.get(e.src, nd + 1):
                        best[e.src] = nd
                        heapq.heappush(heap, (nd, e.src))
        return done

    def lex_shortest(self, source: str, target: str) -> list[Edge] | None:
        """Depth-first walk over tight edges in ID order; the first simple path that
        reaches `target` is the lexicographically first shortest path."""
        if source == target:
            return [] if source in self.nodes else None
        dist = self.distances_to(target, stop_at=source)
        if source not in dist:
            return None
        path: list[Edge] = []
        visited = {source}

        def tight(node: str):
            for e in self.out.get(node, ()):  # already in ID order
                if e.dst in dist and self.weight[e.sid] + dist[e.dst] == dist[node]:
                    yield e

        stack = [tight(source)]
        while stack:
            e = next(stack[-1], None)
            if e is None:
                stack.pop()
                if path:
                    visited.discard(path.pop().dst)
                continue
            if e.dst in visited:
                continue
            path.append(e)
            if e.dst == target:
                return path
            visited.add(e.dst)
            stack.append(tight(e.dst))
        return None

    def brute_force(self, source: str, target: str) -> list[Edge] | None:
        """All simple paths; used only to test `lex_shortest` on small graphs."""
        found: list[tuple[int, list[int], list[Edge]]] = []

        def walk(node, seen, path, total):
            if node == target:
                found.append((total, [self.rank[e.sid] for e in path], list(path)))
                return
            for e in self.out.get(node, ()):
                if e.dst not in seen:
                    seen.add(e.dst)
                    path.append(e)
                    walk(e.dst, seen, path, total + self.weight[e.sid])
                    path.pop()
                    seen.discard(e.dst)

        if source not in self.nodes or target not in self.nodes:
            return None
        walk(source, {source}, [], 0)
        return min(found, key=lambda item: item[:2])[2] if found else None
