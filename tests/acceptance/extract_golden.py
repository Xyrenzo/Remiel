#!/usr/bin/env python3
"""Extracts the ТЗ example JSON verbatim from references/official_case.txt into golden/."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
text = (ROOT / "references" / "official_case.txt").read_text(encoding="utf-8")


def objects(position: int, count: int):
    found = []
    while len(found) < count:
        position = text.index("{", position)
        depth, end, quoted = 0, position, False
        while True:
            char = text[end]
            if char == '"':
                quoted = not quoted  # the examples contain no escaped quotes
            elif not quoted and char == "{":
                depth += 1
            elif not quoted and char == "}":
                depth -= 1
                if depth == 0:
                    break
            end += 1
        raw = re.sub(r"\s*\n\s*", " ", text[position:end + 1])  # undo docx line wraps
        found.append(json.loads(raw))
        position = end + 1
    return found


trip, assess_out, question, answer = objects(text.index('{ "trip_id": "T-001"'), 4)
target = Path(__file__).resolve().parent / "golden"
target.mkdir(exist_ok=True)
for name, value in [("T-001.input.json", trip), ("T-001.assess.json", assess_out),
                    ("Q-001.question.json", question), ("Q-001.answer.json", answer)]:
    (target / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n",
                               encoding="utf-8", newline="\n")
fixture = Path(__file__).resolve().parent / "fixtures" / "AT-01" / "trips.jsonl"
assert json.loads(fixture.read_text(encoding="utf-8")) == trip, "AT-01 differs from the ТЗ JSON"
print("golden files written; AT-01 input is identical to the ТЗ JSON")
