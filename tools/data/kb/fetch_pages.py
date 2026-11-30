"""Fetches the source pages that KB enrichment cites, into a gitignored cache. Needs network; only for
preparation. The KB build never reads the cache: texts and quoted bases are committed under
tools/data/kb/. verify_quotes.py checks every quoted basis against these cached copies.

usage: python -X utf8 tools/data/kb/fetch_pages.py [--cache <dir>] [--refresh]

pages.json lists what to fetch:
  {"id": ..., "wiki": "ru.wikipedia", "title": ...}   plain-text extract via the MediaWiki API
  {"id": ..., "url": ...}                             raw HTML plus a tag-stripped text copy
"""
import argparse
import datetime
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
AGENT = "kb-source-fetch/1.0 (offline knowledge base preparation)"
# Windows consoles and the shared cache used by several worktrees.
DEFAULT_CACHE = os.environ.get("KB_SOURCES_DIR") or os.path.join(ROOT, ".cache", "kb-sources")


def get(url, attempts=4):
    for attempt in range(attempts):
        try:
            return get_once(url)
        except urllib.error.HTTPError as error:
            if error.code != 429 or attempt == attempts - 1:
                raise
            time.sleep(int(error.headers.get("Retry-After") or 0) or 20 * (attempt + 1))


def get_once(url):
    time.sleep(1.5)  # polite pacing; Wikimedia answers bursts with HTTP 429
    request = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept-Language": "ru,en;q=0.8,kk;q=0.7"})
    with urllib.request.urlopen(request, timeout=45) as response:
        return response.read(), response.headers.get_content_charset() or "utf-8", response.geturl()


def strip_tags(text):
    text = re.sub(r"(?is)<(script|style|noscript|svg).*?</\1>", " ", text)
    text = re.sub(r"(?i)<(br|/p|/div|/li|/h[1-6]|/tr)[^>]*>", "\n", text)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    return "\n".join(line for line in (" ".join(part.split()) for part in text.split("\n")) if line)


def wiki(host, title):
    query = urllib.parse.urlencode({
        "action": "query", "format": "json", "formatversion": "2", "redirects": "1",
        "prop": "extracts|revisions|info", "explaintext": "1", "rvprop": "ids|timestamp", "inprop": "url",
        "titles": title,
    })
    body, _, _ = get(f"https://{host}.org/w/api.php?{query}")
    page = json.loads(body)["query"]["pages"][0]
    if page.get("missing"):
        raise LookupError(f"missing page {host}: {title}")
    revision = page["revisions"][0]
    return page["extract"], {"url": page["fullurl"], "title": page["title"], "revision": revision["revid"],
                             "revision_at": revision["timestamp"]}


def fetch(entry, cache):
    if "wiki" in entry:
        text, meta = wiki(entry["wiki"], entry["title"])
    else:
        body, charset, final = get(entry["url"])
        with open(os.path.join(cache, entry["id"] + ".html"), "wb") as fh:
            fh.write(body)
        text = strip_tags(body.decode(charset, errors="replace"))
        meta = {"url": entry["url"], "final_url": final}
    meta.update(id=entry["id"], retrieved_at=datetime.date.today().isoformat(),
                sha256=hashlib.sha256(text.encode("utf-8")).hexdigest(), chars=len(text))
    with open(os.path.join(cache, entry["id"] + ".txt"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    with open(os.path.join(cache, entry["id"] + ".meta.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=DEFAULT_CACHE)
    ap.add_argument("--pages", default=os.path.join(HERE, "pages.json"))
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    failed = 0
    for entry in json.load(open(args.pages, encoding="utf-8")):
        if not args.refresh and os.path.exists(os.path.join(args.cache, entry["id"] + ".meta.json")):
            continue
        try:
            meta = fetch(entry, args.cache)
            print(f"ok   {entry['id']} {meta['chars']} chars")
        except Exception as error:  # report and continue: a dead page must not hide the others
            failed += 1
            print(f"FAIL {entry['id']}: {error}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
