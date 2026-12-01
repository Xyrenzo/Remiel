"""Builds data/kb/places.jsonl (kb.ts contract). Deterministic, offline.

usage: python tools/data/kb/build_kb.py [--roads <geo/roads.geojson>] [--out data/kb/places.jsonl] [--no-derived]

Inputs: data/kb/raw/osm_pois.json (extract_osm.py), data/kb/raw/wikidata.json (fetch_wikidata.py),
curated.py + curated_extra.py (hand-written, sourced), enrich_*.py (sourced additions with quoted bases),
data/kb/raw/derived.json (derive.ts; see README.md), roads graph (optional; without it graph links are null).
"""
import argparse
import collections
import hashlib
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, HERE)
import curated  # noqa: E402
import auto  # noqa: E402

try:
    import curated_extra  # noqa: E402,F401  (appends to curated.PLACES / curated.SOURCES)
except ModuleNotFoundError:
    pass

import enrich_content  # noqa: E402
import representative_points  # noqa: E402
import enrich_records  # noqa: E402,F401  (appends new records to curated.PLACES)
import enrich_sources  # noqa: E402

OSM_ACCESSED = "2026-11-28"
SNAP_LIMIT_M = 1000.0
LANGS = ("kk", "ru", "en")


def dist_m(lon1, lat1, lon2, lat2):
    """Equirectangular distance, adequate for snapping within a few kilometres."""
    x = math.radians(lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    y = math.radians(lat2 - lat1)
    return 6371008.8 * math.hypot(x, y)


class Graph:
    """Nearest node of the largest connected component of the routing graph."""

    CELL = 0.02

    def __init__(self, path):
        raw = open(path, "rb").read()
        self.sha256 = hashlib.sha256(raw).hexdigest()
        doc = json.loads(raw)
        coords, parent = {}, {}

        def find(a):
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        for f in doc["features"]:
            p, g = f["properties"], f["geometry"]["coordinates"]
            a, b = str(p["from"]), str(p["to"])
            for n, c in ((a, g[0]), (b, g[-1])):
                coords[n] = c
                parent.setdefault(n, n)
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[ra] = rb
        sizes = collections.Counter(find(n) for n in coords)
        main = max(sizes.items(), key=lambda kv: (kv[1], kv[0]))[0]
        self.grid = collections.defaultdict(list)
        for n, c in coords.items():
            if find(n) == main:
                self.grid[(int(c[0] / self.CELL), int(c[1] / self.CELL))].append((n, c))

    def snap(self, lon, lat):
        cx, cy = int(lon / self.CELL), int(lat / self.CELL)
        best = None
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for n, c in self.grid.get((cx + dx, cy + dy), ()):
                    d = dist_m(lon, lat, c[0], c[1])
                    if best is None or (d, n) < (best[0], best[1]):
                        best = (d, n)
        if best is None or best[0] > SNAP_LIMIT_M:
            return None
        return best[1], round(best[0])


def osm_source(ref):
    return {"id": "osm", "kind": "osm", "url": f"https://www.openstreetmap.org/{ref}",
            "title": f"OpenStreetMap {ref} (extract of 2026-11-27)", "publisher": "OpenStreetMap contributors",
            "license": "ODbL 1.0", "accessed_at": OSM_ACCESSED}


def wikidata_source(qid, accessed):
    return {"id": "wikidata", "kind": "wikidata", "url": f"https://www.wikidata.org/wiki/{qid}",
            "title": f"Wikidata {qid}", "publisher": "Wikidata", "license": "CC0 1.0", "accessed_at": accessed}


def norm(name):
    return " ".join(re.findall(r"\w+", name.lower().replace("ё", "е")))


def name_meta(names, tags, wd_labels):
    meta = {}
    for lang in LANGS:
        value = names[lang]
        if tags.get(f"name:{lang}") == value or (lang != "en" and tags.get("name") == value):
            meta[lang] = {"origin": "osm_tag", "status": "needs_review"}
        elif wd_labels.get(lang) == value:
            meta[lang] = {"origin": "wikidata", "status": "needs_review"}
        elif lang == "ru":
            meta[lang] = {"origin": "authored", "status": "needs_review"}
        else:
            meta[lang] = {"origin": "translated", "status": "machine_translated", "from": "ru"}
    return meta


AUTHORED_META = {
    "kk": {"origin": "translated", "status": "machine_translated", "from": "ru"},
    "ru": {"origin": "authored", "status": "needs_review"},
    "en": {"origin": "translated", "status": "machine_translated", "from": "ru"},
}


def make_field(spec):
    field = {"text": spec["text"], "i18n": spec.get("i18n", AUTHORED_META), "source_ids": spec["source_ids"],
             "basis": spec["basis"], "confidence": spec["confidence"]}
    for key in ("method", "as_of", "notes", "quotes", "scope"):
        if spec.get(key):
            field[key] = spec[key]
    return field


def graph_link(graph, coords):
    snap = graph.snap(*coords) if graph and coords else None
    if not snap:
        return {"node_id": None, "snap_distance_m": None, "graph_sha256": graph.sha256 if graph else None}
    return {"node_id": snap[0], "snap_distance_m": snap[1], "graph_sha256": graph.sha256}


def source_entry(sid):
    return {"id": sid, **(enrich_sources.SOURCES.get(sid) or curated.SOURCES[sid])}


def add_sources(record, ids):
    known = {s["id"] for s in record["sources"]}
    for sid in ids:
        if sid not in known:
            record["sources"].append(source_entry(sid))
            known.add(sid)


def extend_field(record, name, spec):
    """Adds sourced text to a field. An existing text is kept first, so its facts stay citable."""
    ids = list(dict.fromkeys(sid for sid, _ in spec["quotes"]))
    add_sources(record, ids)
    quotes = [{"source_id": sid, "text": text} for sid, text in spec["quotes"]]
    old = record["fields"].get(name)
    if old:
        if old["basis"] != "stated":
            raise SystemExit(f"{record['id']}#{name}: sourced text must not be merged into an inferred field")
        text = {lang: f"{old['text'][lang]} {spec['text'][lang]}" for lang in LANGS}
        ids = list(dict.fromkeys([*old["source_ids"], *ids]))
    else:
        text = spec["text"]
    notes = " ".join(n for n in ((old or {}).get("notes"), spec.get("notes")) if n)
    record["fields"][name] = make_field({
        "text": text, "source_ids": ids, "basis": "stated", "confidence": spec.get("confidence", "medium"),
        "quotes": quotes, "notes": notes or None, "as_of": spec.get("as_of") or (old or {}).get("as_of"),
        "scope": spec.get("scope"),
    })


def enrich(places, derived):
    by_id = {p["id"]: p for p in places}
    for pid, spec in enrich_content.DESCRIPTIONS.items():
        extend_field(by_id[pid], "description", spec)
    for spec in enrich_content.FIELDS:
        extend_field(by_id[spec["place"]], spec["field"], spec)
    for pid, entry in (derived or {}).get("places", {}).items():
        record = by_id[pid]
        known = {s["id"] for s in record["sources"]}
        record["sources"].extend(s for s in entry["sources"] if s["id"] not in known)
        for name, field in entry["fields"].items():
            if name in record["fields"]:
                raise SystemExit(f"{pid}#{name}: a derived field would overwrite a sourced one")
            record["fields"][name] = make_field({**field, "basis": "inferred", "as_of": derived["as_of"]})


def build(roads, out, derived_path):
    osm_doc = json.load(open(os.path.join(ROOT, "data/kb/raw/osm_pois.json"), encoding="utf-8"))
    wd_doc = json.load(open(os.path.join(ROOT, "data/kb/raw/wikidata.json"), encoding="utf-8"))
    by_ref = {i["ref"]: i for i in osm_doc["items"]}
    graph = Graph(roads) if roads else None
    places = []

    for spec in curated.PLACES:
        item = by_ref[spec["osm"]] if spec["osm"] else None
        qid = spec["wikidata"]
        wd = wd_doc["entities"].get(qid, {}) if qid else {}
        sources = []
        if item:
            sources.append(osm_source(item["ref"]))
        if qid and wd:
            sources.append(wikidata_source(qid, wd_doc["source"]["accessed_at"]))
        for sid in spec["extra_sources"]:
            sources.append({"id": sid, **curated.SOURCES[sid]})
        known = {s["id"] for s in sources}
        fields = {}
        for fname, fspec in spec["fields"].items():
            ids = [s for s in fspec["source_ids"] if s != "wikidata" or "wikidata" in known]
            for sid in ids:
                if sid not in known:
                    sources.append({"id": sid, **curated.SOURCES[sid]})
                    known.add(sid)
            fields[fname] = make_field({**fspec, "source_ids": ids})
        unesco = spec["unesco"]
        coords = [item["lon"], item["lat"]] if item else None
        tags = item["tags"] if item else {}
        aliases, seen = [], {norm(v) for v in spec["names"].values()}
        for alias in spec["aliases"]:
            if norm(alias) and alias not in spec["names"].values() and alias not in aliases:
                aliases.append(alias)
        record = {
            "id": spec["id"], "type": spec["type"], "names": spec["names"],
            "names_i18n": name_meta(spec["names"], tags, wd.get("labels", {})),
            "aliases": aliases, "coordinates": coords,
            "geo": {"source_id": "osm", "method": item["method"], "confidence": "medium"} if item else None,
            "graph": graph_link(graph, coords),
            "flags": {"sacred": spec["sacred"], "unesco": unesco, "key_place": spec["key"]},
            "fields": fields, "sources": sources,
        }
        if spec.get("geo_note"):
            record["geo"].update(confidence="low", note=spec["geo_note"])
        if item:
            record["osm"] = {"ref": item["ref"], "tags": {k: v for k, v in tags.items() if keep_tag(k)}}
        places.append(record)

    curated_refs = {s["osm"] for s in curated.PLACES if s["osm"]}
    taken = {norm(n) for p in places for n in [*p["names"].values(), *p["aliases"]]}
    for rec in auto.records(osm_doc["items"], curated_refs | auto.EXCLUDE, taken, dist_m):
        item = by_ref[rec.pop("_ref")]
        coords = [item["lon"], item["lat"]]
        fields = {k: make_field(v) for k, v in rec.pop("fields").items()}
        record = {
            "id": rec["id"], "type": rec["type"], "names": rec["names"], "names_i18n": rec["names_i18n"],
            "aliases": rec["aliases"], "coordinates": coords,
            "geo": {"source_id": "osm", "method": item["method"], "confidence": "medium"},
            "graph": graph_link(graph, coords),
            "flags": {"sacred": False, "unesco": None,
                      "key_place": rec["type"] == "settlement" and rec["names"]["ru"] in auto.KEY_SETTLEMENTS},
            "fields": fields, "sources": [osm_source(item["ref"])],
            "osm": {"ref": item["ref"], "tags": {k: v for k, v in item["tags"].items() if keep_tag(k)}},
        }
        if rec.get("near_place_id"):
            record["near_place_id"] = rec["near_place_id"]
        places.append(record)

    derived = None
    if derived_path and os.path.exists(derived_path):
        derived = json.load(open(derived_path, encoding="utf-8"))
    enrich(places, derived)
    # Organisations and zones get a derived, labelled point that is never linked to the graph.
    representative_points.apply(places)
    places.sort(key=lambda p: p["id"])
    dup = [k for k, v in collections.Counter(p["id"] for p in places).items() if v > 1]
    if dup:
        raise SystemExit(f"duplicate ids: {dup}")
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        for p in places:
            fh.write(json.dumps(p, ensure_ascii=False, separators=(",", ":")) + "\n")
    types = collections.Counter(p["type"] for p in places)
    linked = sum(1 for p in places if p["graph"]["node_id"])
    print(f"{len(places)} places, {linked} linked to graph {graph.sha256[:12] if graph else '-'}")
    print(json.dumps(dict(sorted(types.items()))))


def keep_tag(key):
    """Provenance tags only: no phones/e-mails (contacts come only from official sources)."""
    if key.startswith(("name", "alt_name", "old_name")):
        return key in ("name", "name:kk", "name:ru", "name:en", "alt_name", "old_name")
    return not key.startswith(("phone", "contact:", "website", "description"))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--roads")
    ap.add_argument("--out", default=os.path.join(ROOT, "data/kb/places.jsonl"))
    ap.add_argument("--derived", default=os.path.join(ROOT, "data/kb/raw/derived.json"))
    ap.add_argument("--no-derived", action="store_true", help="first pass: the input of the derive scripts")
    args = ap.parse_args()
    build(args.roads, args.out, None if args.no_derived else args.derived)
