# Evaluation results

Split names changed on 2026-12-01 (ТЗ §6.3, see `data/manifests/val_freeze.json`):

| Now | Before 2026-12-01 | Role |
|---|---|---|
| `val` | `test` (questions) + `val` (trips) | frozen validation, never used for tuning |
| `dev` | `val` (questions) | development questions the assistant was tuned on |
| `train` | `train` | unchanged |

- `review_2026-12-01/` and `assess_val.jsonl`, `answers_val.jsonl` (+ `.calc.jsonl`) use the new names.
- `val.summary.json`, `test.summary.json`, `master_13812fd.summary.json`, `answers_val.review.json` and
  `val_kb_diagnosis.md` are earlier reports and use the old names: their "val" is today's `dev`, their
  "test" is today's `val`.
