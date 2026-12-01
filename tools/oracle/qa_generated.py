"""Answerable questions generated from KB fields, so the question sets carry about 15 % refusals (ТЗ §6.3).

The selection is a fixed rule, chosen before any measurement and never tuned on answers: KB places in ID order,
the field kinds below in turn, the first field of each kind whose text holds an extractable number in all three
languages; (place, field) pairs already asked in qa_bank.KB_QUESTIONS are skipped. The gold fact is that number,
taken from the cited field itself, so a correct answer has to come from that field. Questions go to `train`, every
third one to `dev`; the frozen `val` split is not touched. User confirmation for the published questions and gold is recorded in data/trips_labels/manual_review.md.
"""
from __future__ import annotations

import re

LANGS = ("kk", "ru", "en")
COUNT = 62  # 186 questions: 63 refusals of about 420 questions in all splits is 15 %

# field: (question templates kk / ru / en with {name}, extractor of the gold number from the field text)
NUMBER_KM = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:км|km)\b")
TEMPLATES = {
    "elevation": ("{name} теңіз деңгейінен қандай биіктікте орналасқан?",
                  "На какой высоте над уровнем моря находится {name}?",
                  "What is the elevation of {name} above sea level?"),
    "hours": ("{name} жұмыс уақыты қандай?", "Какие часы работы у {name}?", "What are the opening hours of {name}?"),
    "nearby_fuel": ("{name} маңындағы ең жақын жанармай бекеті қайда?", "Где ближайшая заправка возле {name}?",
                    "Where is the nearest fuel station near {name}?"),
    "nearby_water": ("{name} маңында су қайдан алуға болады?", "Где набрать воды рядом с {name}?",
                     "Where can I get water near {name}?"),
    "nearby_medical": ("{name} маңындағы ең жақын медпункт қайда?", "Где ближайший медпункт рядом с {name}?",
                       "Where is the nearest medical facility near {name}?"),
    "road": ("{name} жолы қандай?", "Какая дорога ведёт к {name}?", "What is the road to {name} like?"),
}


def _number(field: str, text: str) -> str | None:
    if field == "elevation":
        found = re.search(r"(?<![\d.,−-])(\d+)\s*(?:м|m)\b", text)
        return found.group(1) if found else None
    if field == "hours":
        found = re.search(r"\b(\d{1,2}:\d{2})\b", text)
        return found.group(1) if found else None
    found = NUMBER_KM.search(text)
    return found.group(1) if found else None


def _pattern(value: str) -> str:
    """The number as written, with either decimal separator and no digits around it."""
    body = re.escape(value.replace(",", ".")).replace(r"\.", "[.,]")
    return rf"(?<![\d.,]){body}(?![\d])"


def generated(places: dict, asked: set[tuple[str, str]]) -> list[tuple[str, str, str, dict, dict]]:
    """(split, qid, lang, question record, gold record) for COUNT facts × 3 languages."""
    candidates: dict[str, list[tuple[str, str, str]]] = {field: [] for field in TEMPLATES}
    for place_id in sorted(places):
        place = places[place_id]
        for field in TEMPLATES:
            value = place["fields"].get(field)
            if not value or (place_id, field) in asked:
                continue
            numbers = [_number(field, value["text"].get(lang) or "") for lang in LANGS]
            names = [place["names"].get(lang) for lang in LANGS]
            if all(numbers) and len(set(numbers)) == 1 and all(names):
                candidates[field].append((place_id, field, numbers[0]))
    chosen: list[tuple[str, str, str]] = []
    while len(chosen) < COUNT and any(candidates.values()):
        for field in TEMPLATES:
            if candidates[field] and len(chosen) < COUNT:
                chosen.append(candidates[field].pop(0))
    rows = []
    for index, (place_id, field, number) in enumerate(chosen):
        split = "val" if index % 3 == 2 else "train"  # make_qa writes its "val" questions to the dev split
        place = places[place_id]
        records = [s for s in place["sources"] if s["id"] in place["fields"][field]["source_ids"]]
        for lang, template in zip(LANGS, TEMPLATES[field], strict=True):
            qid = f"QG-{field.replace('_', '-')}-{place_id}-{lang}"
            question = {"qid": qid, "question": template.format(name=place["names"][lang]), "lang": lang}
            gold = {
                "qid": qid, "lang": lang, "category": "kb_generated", "graph": "region", "should_abstain": False,
                "facts": [[_pattern(number)]], "citations_any": [f"kb:place:{place_id}#{field}"],
                "reference": {"text": place["fields"][field]["text"][lang], "sources": records,
                              "i18n": place["fields"][field]["i18n"][lang], "generated": True},
            }
            rows.append((split, qid, lang, question, gold))
    return rows
