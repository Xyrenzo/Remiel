"""Checks that every quoted basis in the KB occurs in the cached copy of its source page.

usage: python -X utf8 tools/data/kb/verify_quotes.py [--cache <dir>]   (after fetch_pages.py)
A page that changed since retrieval can fail here; the KB keeps the retrieval date, and the SHA-256 of
the fetched text is in the cache metadata and in wiki_revisions.json.
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, HERE)
from enrich_sources import CACHE_PAGE  # noqa: E402
from fetch_pages import DEFAULT_CACHE  # noqa: E402


def normal(text):
    return " ".join(text.replace("\xa0", " ").replace("́", "").split())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=DEFAULT_CACHE)
    args = ap.parse_args()
    pages, total, failed = {}, 0, 0
    for line in open(os.path.join(ROOT, "data/kb/places.jsonl"), encoding="utf-8"):
        place = json.loads(line)
        for name, field in place["fields"].items():
            for quote in field.get("quotes", []):
                total += 1
                page = CACHE_PAGE.get(quote["source_id"], quote["source_id"])
                if page not in pages:
                    path = os.path.join(args.cache, page + ".txt")
                    pages[page] = normal(open(path, encoding="utf-8").read()) if os.path.exists(path) else None
                if pages[page] is None or normal(quote["text"]) not in pages[page]:
                    failed += 1
                    why = "page not cached" if pages[page] is None else "words not found"
                    print(f"{place['id']}#{name} [{quote['source_id']}] {why}: {quote['text'][:90]}")
    print(f"{total} quotes, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
