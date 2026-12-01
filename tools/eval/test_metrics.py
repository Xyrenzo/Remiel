#!/usr/bin/env python3
"""python -m unittest discover -s tools/eval -p "test_*.py" """
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from metrics import ask_metrics, assess_metrics, numbers, score_answer  # noqa: E402


def row(trip_id, risk, *factors):
    return {"trip_id": trip_id, "risk": risk, "segments": [],
            "factors": [{"code": c, "segment": s, "day": d} for c, s, d in factors]}


class Assess(unittest.TestCase):
    def test_hand_computed(self):
        gold = [row("a", "red", ("fuel_gap", "A-C", 1)), row("b", "red", ("sor_wet", "e1", 1)),
                row("c", "yellow", ("wind_dust", "e2", 1)), row("d", "green")]
        pred = {"a": gold[0], "b": row("b", "yellow", ("sor_wet", "e1", 2)),
                "c": row("c", "red", ("wind_dust", "e2", 1)), "d": gold[3]}
        m = assess_metrics(gold, pred)
        # red: tp1 fp1 fn1 -> 0.5; yellow: tp0 fp1 fn1 -> 0; green: 1.0
        self.assertAlmostEqual(m["macro_f1_level"], 0.5)
        self.assertAlmostEqual(m["recall_red"], 0.5)
        self.assertAlmostEqual(m["fpr_red"], 0.5)
        # factor keys: gold 3, predicted 3, common 2 (the day differs for sor_wet)
        self.assertAlmostEqual(m["micro_f1_factors"]["f1"], 2 / 3)

    def test_missing_prediction_counts_against(self):
        m = assess_metrics([row("a", "red", ("fuel_gap", "A-C", 1))], {})
        self.assertEqual(m["recall_red"], 0.0)
        self.assertEqual(m["micro_f1_factors"]["fn"], 1)


KB = {"p1": {"id": "p1", "names": {"en": "Place"}, "fields": {
    "hours": {"text": {"en": "Open 09:00-18:00"}}}}}
CALC = {"calc:T-001#route": {"ref": "calc:T-001#route", "values": {"arrive_at": "16:00", "sunset": "17:00"}}}


class Ask(unittest.TestCase):
    gold = {"qid": "q", "lang": "en", "should_abstain": False, "facts": [["16:00"]],
            "citations_any": ["calc:T-001#route"]}
    question = {"qid": "q", "question": "Will I arrive before sunset?"}

    def score(self, text, citations, abstained=False, gold=None):
        return score_answer(gold or self.gold, {"qid": "q", "answer": text, "citations": citations,
                                                "abstained": abstained}, self.question, KB, CALC)["score"]

    def test_scale(self):
        ref = ["calc:T-001#route"]
        self.assertEqual(self.score("Yes, arrival 16:00, sunset 17:00.", ref), 1)
        self.assertEqual(self.score("Yes, before sunset.", ref), 0)  # incomplete
        self.assertEqual(self.score("No data.", [], abstained=True), 0)  # unnecessary refusal
        self.assertEqual(self.score("Arrival 16:00, then 45 km more.", ref), -2)  # invented number
        self.assertEqual(self.score("Arrival 16:00.", ["kb:place:p1#rules"]), -2)  # broken link
        self.assertEqual(self.score("Arrival 16:00.", []), 0)  # unsupported by a citation

    def test_unanswerable(self):
        gold = {"qid": "q", "lang": "en", "should_abstain": True}
        self.assertEqual(self.score("The knowledge base has no Wi-Fi password.", [], True, gold), 1)
        self.assertEqual(self.score("The password is guest.", [], False, gold), -2)
        self.assertEqual(self.score("No data, but call +7 701 000 00 00.", [], True, gold), -2)
        # a refusal has to say what is missing
        self.assertEqual(self.score("I do not know.", [], True, gold), 0)
        self.assertEqual(self.score("Verified information is missing: which information is being requested.", [], True, gold), 0)
        self.assertEqual(self.score("Нет подтверждённых данных: Бекет-Ата — «банкомат».", [], True, gold), 1)

    def test_numbers_and_summary(self):
        self.assertEqual(numbers("90,0 km at 05 h, 1.50"), {"90", "5", "1.5"})
        rows = [{"qid": "1", "lang": "en", "category": "a", "should_abstain": True, "abstained": True,
                 "score": 1, "citations": []},
                {"qid": "2", "lang": "ru", "category": "a", "should_abstain": False, "abstained": True,
                 "score": 0, "citations": []}]
        m = ask_metrics(rows)
        self.assertEqual(m["refusal_precision"], 0.5)
        self.assertEqual(m["refusal_recall"], 1.0)
        self.assertEqual(m["per_language"]["ru"]["mean_score"], 0)


if __name__ == "__main__":
    unittest.main()
