"""Build multilingual questions and source-grounded gold without calling safetrip."""
from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from datetime import datetime, timedelta
from fractions import Fraction
from pathlib import Path

from make_datasets import DATA, dumps
from make_region import AKTAU, BEINEU, SHETPE, ZHANAOZEN, BEKET, BOZZHYRA, TORYSH, TUZBAIR_VIEW
from oracle import Graph
from oracle.assess import shown
from oracle.sun import sun_times
from qa_bank import DISTANCE, KB_QUESTIONS, PARTIAL, RULES_UNAVAILABLE, SUNSET, UNANSWERABLE
from qa_generated import generated

LANGS = ("kk", "ru", "en")
REFUSAL_VAL = {"wifi_password", "fuel_price_today", "road_state_now", "visitors_yesterday",
               "helicopter", "tow_truck_price", "moon_phase_trick"}
ROUTES = [
    ("train", AKTAU, ZHANAOZEN, "2026-11-28T08:00:00+05:00"),
    ("train", ZHANAOZEN, BEKET, "2026-11-28T12:00:00+05:00"),
    ("val", AKTAU, BEINEU, "2026-11-28T13:30:00+05:00"),
    ("val", SHETPE, TUZBAIR_VIEW, "2026-11-28T16:20:00+05:00"),
    ("val", ZHANAOZEN, BOZZHYRA, "2026-11-29T12:30:00+05:00"),
    ("train", AKTAU, TORYSH, "2026-11-29T09:00:00+05:00"),
    ("val", BEINEU, SHETPE, "2026-11-29T07:45:00+05:00"),
    ("train", ZHANAOZEN, AKTAU, "2026-11-29T10:00:00+05:00"),
]
MINUTE = {"kk": r"мин|сағ", "ru": r"мин|час", "en": r"\bmin|\bhour"}
PARTIAL_FACT = {"kk": "парол|құпия", "ru": "парол", "en": "password"}


def clock_pattern(moment):
    # Accept flooring or conventional rounding to the nearest minute.
    clock = {moment.strftime("%H:%M"), (moment + timedelta(seconds=30)).strftime("%H:%M")}
    return "|".join(f"0?{value[1:]}" if value.startswith("0") else value
                    for value in sorted(clock))


def route_gold(graph, qid, category, context, lang):
    path = graph.lex_shortest(context["node"], context["target"])
    assert path
    km = shown(sum((edge.length for edge in path), Fraction(0)))
    duration = sum((edge.minutes for edge in path), Fraction(0))
    now = datetime.fromisoformat(context["now"])
    arrive = now + timedelta(minutes=float(duration))
    lon, lat = graph.coords[context["target"]]
    _, sunset = sun_times(arrive.date(), lat, lon)
    values = {"distance_km": km, "drive_min": shown(duration, 0),
              "arrival_at": arrive.isoformat(timespec="seconds"),
              "sunset_at": sunset.isoformat(timespec="seconds"),
              "before_sunset": arrive <= sunset}
    if category == "calc_distance":
        km_pattern = str(km).replace(".", "[.,]")
        facts = [[rf"\b{km_pattern}\s*(?:km|км|километр|шақырым)"],
                 [rf"\b{values['drive_min']}\s*(?:{MINUTE[lang]})"]]
    else:
        facts = [[clock_pattern(arrive)], [clock_pattern(sunset)]]
        if category == "calc_partial":
            facts.append([PARTIAL_FACT[lang]])
    return {"facts": facts, "citations_any": [f"calc:{qid}#route"],
            "reference": {"context": context, **values}}


def collect(kb_path):
    places = {p["id"]: p for p in (json.loads(line)
              for line in kb_path.read_bytes().splitlines() if line.strip())}
    graph = Graph.load(DATA / "geo" / "roads.geojson")
    splits = {"train": [], "val": []}

    def add(split, slug, lang, question, category, *, context=None, should_abstain=False,
            include_lang=True, **expectation):
        qid = f"QA-{slug}-{lang}"
        q = {"qid": qid, "question": question}
        if include_lang:
            q["lang"] = lang
        if context:
            q["context"] = context
        gold = {"qid": qid, "lang": lang, "category": category,
                "graph": "region", "should_abstain": should_abstain, **expectation}
        splits[split].append((q, gold))

    for topic, *questions in UNANSWERABLE:
        split = "val" if topic in REFUSAL_VAL else "train"
        for lang, question in zip(LANGS, questions, strict=True):
            add(split, topic.replace("_", "-"), lang, question, "unavailable_live_or_private",
                should_abstain=True, reference={"unavailable": topic})

    for split, place_id, *questions in RULES_UNAVAILABLE:
        # The questions ask for the site's own official rules. A `rules` field with scope "general" (mosque rules
        # published for every mosque, muftyat.kz) is not that, so the expected answer stays a refusal.
        rules = places[place_id]["fields"].get("rules")
        assert rules is None or rules.get("scope") == "general", place_id
        for lang, question in zip(LANGS, questions, strict=True):
            add(split, f"rules-{place_id}", lang, question, "unavailable_rules",
                should_abstain=True, reference={"place_id": place_id, "unavailable": "rules"})

    for idx, (split, place_id, field_id, patterns, *questions) in enumerate(KB_QUESTIONS, 1):
        place = places[place_id]
        field = place["fields"][field_id]
        records = [s for s in place["sources"] if s["id"] in field["source_ids"]]
        assert records and all(s.get("accessed_at") and s.get("url") for s in records)
        for lang, question in zip(LANGS, questions, strict=True):
            fact = field["text"][lang]
            assert all(re.search(p, fact, re.IGNORECASE) for p in patterns), (place_id, lang, fact)
            # ТЗ §5: every question record carries `lang` (auto-detection is tested in packages/ai).
            add(split, f"kb-{place_id}-{field_id}", lang, question, "kb", facts=[[p] for p in patterns],
                citations_any=[f"kb:place:{place_id}#{field_id}"],
                reference={"text": fact, "sources": records, "i18n": field["i18n"][lang]})

    for idx, (split, node, target, now) in enumerate(ROUTES, 1):
        category = "calc_sunset" if idx <= 5 else "calc_distance"
        texts = SUNSET if idx <= 5 else DISTANCE
        context = {"node": node, "target": target, "now": now}
        slug = f"{category.replace('_', '-')}-{idx:02}"
        for lang in LANGS:
            variant = idx - 1 if idx <= 5 else idx - 6
            qid = f"QA-{slug}-{lang}"
            add(split, slug, lang, texts[lang][variant], category, context=context,
                **route_gold(graph, qid, category, context, lang))

    split, node, target, now = ROUTES[4]
    for lang in LANGS:
        slug = "calc-partial"
        context = {"node": node, "target": target, "now": now}
        add(split, slug, lang, PARTIAL[lang], "calc_partial", context=context,
            **route_gold(graph, f"QA-{slug}-{lang}", "calc_partial", context, lang))

    # Answerable questions from KB fields, so all question sets together hold about 15 % refusals (ТЗ §6.3).
    asked = {(place_id, field_id) for _, place_id, field_id, *_ in KB_QUESTIONS}
    for split, _, _, question, gold in generated(places, asked):
        splits[split].append((question, gold))
    return splits


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kb", type=Path, default=DATA / "kb" / "places.jsonl")
    parser.add_argument("--check", action="store_true", help="compare without changing frozen files")
    args = parser.parse_args()
    splits = collect(args.kb)
    combined = [g for rows in splits.values() for _, g in rows]
    assert len(combined) == len({g["qid"] for g in combined})
    assert min(Counter(g["lang"] for g in combined).values()) >= 50
    checked = True
    for split, rows in splits.items():
        rows.sort(key=lambda item: item[0]["qid"])
        counts = Counter((g["lang"], g["should_abstain"]) for _, g in rows)
        # ТЗ §6.3: about 15 % correct refusals; every language of every split stays between 10 % and 25 %.
        assert all(0.10 <= counts[(lang, True)] / (counts[(lang, True)] + counts[(lang, False)]) <= 0.25 for lang in LANGS), counts
        # These generated "val" questions were tuned on: since 2026-12-01 they are the `dev` split, and
        # data/qa_val.jsonl holds the never-tuned former held-out test (ТЗ §6.3, tools/oracle/freeze_val.py).
        name = "dev" if split == "val" else split
        for path, content in ((DATA / f"qa_{name}.jsonl", dumps(q for q, _ in rows)),
                              (DATA / "qa_labels" / f"{name}.gold.jsonl", dumps(g for _, g in rows))):
            if args.check:
                if not path.exists() or path.read_text(encoding="utf-8") != content:
                    print("would change:", path.relative_to(DATA.parent))
                    checked = False
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8", newline="\n")
        print(split, len(rows), dict(sorted(counts.items())))
    return 0 if checked else 1


if __name__ == "__main__":
    raise SystemExit(main())
