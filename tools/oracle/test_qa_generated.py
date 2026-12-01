"""python -m unittest discover -s tools/oracle -p "test_*.py" — generated questions (ТЗ §6.3, about 15 % refusals)."""
import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from qa_generated import COUNT, LANGS, _pattern, generated  # noqa: E402

DATA = HERE.parents[1] / "data"


class Pattern(unittest.TestCase):
    def test_number_either_separator_no_digits_around(self):
        pattern = _pattern("26.9")
        for text, expected in (("— 26.9 км", True), ("— 26,9 km", True), ("126.9 км", False), ("26.95 км", False)):
            self.assertEqual(bool(re.search(pattern, text)), expected, text)
        self.assertTrue(re.search(_pattern("00:05"), "Mo-Su 00:05-23:50"))


class Generated(unittest.TestCase):
    def test_fixed_rule_three_languages_gold_from_the_cited_field(self):
        places = {p["id"]: p for p in (json.loads(line) for line in (DATA / "kb" / "places.jsonl").read_text(encoding="utf-8").splitlines() if line.strip())}
        rows = generated(places, set())
        self.assertEqual(len(rows), COUNT * len(LANGS))
        self.assertEqual(rows, generated(places, set()), "deterministic")
        for split, qid, lang, question, gold in rows:
            self.assertIn(split, ("train", "val"))
            self.assertEqual(question["lang"], lang)
            field = gold["citations_any"][0].split("#")[1]
            place = gold["citations_any"][0].split(":")[2].split("#")[0]
            text = places[place]["fields"][field]["text"][lang]
            self.assertTrue(re.search(gold["facts"][0][0], text), (qid, text))

    def test_all_question_sets_hold_about_15_percent_refusals_and_every_record_has_lang(self):
        total = refusals = 0
        for split in ("train", "dev", "val"):
            gold = [json.loads(line) for line in (DATA / "qa_labels" / f"{split}.gold.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
            questions = [json.loads(line) for line in (DATA / f"qa_{split}.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
            self.assertTrue(all(q.get("lang") in LANGS for q in questions), split)
            total += len(gold)
            refusals += sum(g["should_abstain"] for g in gold)
        self.assertAlmostEqual(refusals / total, 0.15, delta=0.02)


if __name__ == "__main__":
    unittest.main()
