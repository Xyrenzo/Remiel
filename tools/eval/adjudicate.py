"""Recompute the +1/0/−2 scores from a hash-bound, item-level QA review."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from evaluate import DATA, read_jsonl, sha256
from metrics import ask_metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("answers", type=Path)
    parser.add_argument("review", type=Path)
    parser.add_argument("--gold", type=Path, default=DATA / "qa_labels" / "val.gold.jsonl")
    args = parser.parse_args()
    review = json.loads(args.review.read_text(encoding="utf-8"))
    if sha256(args.answers) != review["answers_sha256"] or sha256(args.gold) != review["gold_sha256"]:
        parser.error("The review is bound to a different answers file or gold revision.")
    if "calc_sha256" in review:
        calc = args.answers.with_name(args.answers.name + ".calc.jsonl")
        if not calc.is_file() or sha256(calc) != review["calc_sha256"]:
            parser.error("The review is bound to a different calculation sidecar.")
    answers, gold = read_jsonl(args.answers), read_jsonl(args.gold)
    ids = {row["qid"] for row in gold}
    answers_by_id = {row["qid"]: row for row in answers}
    decisions = {}
    for item in review["decisions"]:
        for qid in item["qids"]:
            if qid in decisions or item["score"] not in (-2, 0, 1):
                parser.error(f"Duplicate or invalid decision for {qid}")
            decisions[qid] = item["score"]
    if (answers_by_id.keys() != ids or len(answers) != len(ids) or
            decisions.keys() != ids or len(gold) != len(ids)):
        parser.error("Every gold qid needs exactly one answer and one decision.")
    rows = [{**row, "score": decisions[row["qid"]]} for row in gold]
    result = ask_metrics(rows)
    print(json.dumps({k: result[k] for k in ("overall", "per_language", "per_category")},
                     ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
