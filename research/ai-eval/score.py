"""Score the evaluated output with the independent S12 QA metric implementation."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools" / "eval"))
from metrics import ask_metrics, score_answer  # noqa: E402


def by_key(path, key):
    with open(path, encoding="utf-8") as source:
        rows = [json.loads(line) for line in source if line.strip()]
    return {row[key]: row for row in rows}


questions, labels, kb, answers = sys.argv[1:]
q = by_key(questions, "qid")
gold = by_key(labels, "qid")
places = by_key(kb, "id")
answer = by_key(answers, "qid")
calc = by_key(answers + ".calc.jsonl", "ref")
report = ask_metrics([score_answer(label, answer.get(qid), q[qid], places, calc)
                      for qid, label in gold.items()])
# Explicit languages are part of competition correctness.
report["language_errors"] = [qid for qid, a in answer.items() if a["lang"] != gold[qid]["lang"]]
print(json.dumps(report, ensure_ascii=True))
