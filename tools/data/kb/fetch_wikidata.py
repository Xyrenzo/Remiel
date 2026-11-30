"""Fetches CC0 labels/aliases/descriptions (kk, ru, en) and P625 for every QID referenced by the OSM
extract, plus the extra QIDs listed below. Preparation-time only (assess/ask never use the network).

usage: python tools/data/kb/fetch_wikidata.py data/kb/raw/osm_pois.json data/kb/raw/wikidata.json
"""
import json
import sys
import time
import urllib.parse
import urllib.request

# objects named in R1 / the brief that OSM does not tag with a QID
EXTRA = ["Q124221981", "Q12567075", "Q48816047", "Q378582", "Q25490231", "Q616509"]
LANGS = ["kk", "ru", "en", "kk-latn"]


def main(osm_path: str, out_path: str) -> None:
    items = json.load(open(osm_path, encoding="utf-8"))["items"]
    qids = sorted({i["tags"]["wikidata"] for i in items if "wikidata" in i["tags"]} | set(EXTRA),
                  key=lambda q: int(q[1:]))
    out: dict[str, dict] = {}
    for start in range(0, len(qids), 40):
        params = urllib.parse.urlencode({
            "action": "wbgetentities", "format": "json", "ids": "|".join(qids[start:start + 40]),
            "props": "labels|aliases|descriptions|claims", "languages": "|".join(LANGS),
        })
        req = urllib.request.Request("https://www.wikidata.org/w/api.php?" + params,
                                     headers={"User-Agent": "kb-build-script/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.load(resp)
        for qid, ent in data.get("entities", {}).items():
            coords = None
            for claim in ent.get("claims", {}).get("P625", []):
                v = claim.get("mainsnak", {}).get("datavalue", {}).get("value")
                if v:
                    coords = [round(v["longitude"], 7), round(v["latitude"], 7)]
                    break
            out[qid] = {
                "labels": {k: v["value"] for k, v in sorted(ent.get("labels", {}).items())},
                "aliases": {k: [a["value"] for a in v] for k, v in sorted(ent.get("aliases", {}).items())},
                "descriptions": {k: v["value"] for k, v in sorted(ent.get("descriptions", {}).items())},
                "p625": coords,
            }
        time.sleep(1)
    doc = {"source": {"url": "https://www.wikidata.org/w/api.php", "license": "CC0 1.0",
                      "accessed_at": time.strftime("%Y-%m-%d")},
           "entities": {q: out[q] for q in qids if q in out}}
    with open(out_path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    print(len(doc["entities"]), "entities of", len(qids))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
