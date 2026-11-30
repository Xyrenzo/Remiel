import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from evaluate import sha256, write_jsonl


class Adjudication(unittest.TestCase):
    def test_review_rejects_a_changed_or_missing_calculation_sidecar(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            answers = root / "answers.jsonl"
            calc = root / "answers.jsonl.calc.jsonl"
            gold = root / "gold.jsonl"
            review = root / "review.json"
            write_jsonl(answers, [{"qid": "q", "citations": ["calc:q#route"]}])
            write_jsonl(calc, [{"ref": "calc:q#route", "values": {"drive_min": 90}}])
            write_jsonl(gold, [{"qid": "q", "lang": "en", "category": "calc", "should_abstain": False}])
            review.write_text(json.dumps({
                "answers_sha256": sha256(answers),
                "calc_sha256": sha256(calc),
                "gold_sha256": sha256(gold),
                "decisions": [{"qids": ["q"], "score": 1}],
            }), encoding="utf-8")
            cmd = [sys.executable, str(Path(__file__).with_name("adjudicate.py")),
                   str(answers), str(review), "--gold", str(gold)]

            accepted = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(accepted.returncode, 0, accepted.stderr)
            self.assertEqual(json.loads(accepted.stdout)["overall"]["plus1"], 1)

            write_jsonl(calc, [{"ref": "calc:q#route", "values": {"drive_min": 9}}])
            for state in ("changed", "missing"):
                with self.subTest(state=state):
                    rejected = subprocess.run(cmd, capture_output=True, text=True)
                    self.assertEqual(rejected.returncode, 2, rejected.stderr)
                    self.assertIn("different calculation sidecar", rejected.stderr)
                if state == "changed":
                    calc.unlink()
