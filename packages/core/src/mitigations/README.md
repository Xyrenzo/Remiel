# Mitigation catalogue (`data/mitigations.csv`, owner S4 RISK)

Columns: `code, factor, condition, parameter, text_{kk,ru,en}, status_{kk,ru,en}`.

* `condition`: `always`; for `fuel_gap` only `departure` (the interval that starts at the trip start) or
  `after_refuel` (any later interval).
* One measure per (code, location) for the whole trip (ТЗ §4.7).
* **Competition output** (`assess.jsonl`): `mitigations[]` is `{ "code" }` with **no `parameter`**, as in the
  ТЗ §5.1 example for `fuel_at_start`. `segment` is added only when the same code applies at several places.
  The metric key for this output is therefore (trip_id, code, empty parameter).
* The CSV `parameter` column names the quantity of the verified what-if value
  (`counterfactual.counterfactuals().verifiedChanges`, internal API and UI):

| parameter | unit and meaning |
|---|---|
| `minutes` | whole minutes: start every day this much earlier |
| `liters` | litres to **add** to reach 5 l per person per day |
| `fuel_fraction` | required tank fraction (0..1) at the start, not an increment |
| `vehicles` | required number of vehicles (2) |
| `route_id` | what-if route ID: `safest` or `alternative-<k>` |
| *(empty)* | the measure has no quantity |

A value is reported only after the whole trip was rebuilt with it and assessed again, and the factor
disappeared. Kazakh and English texts are `machine_translated`, Russian is `needs_review`; no human review
of translations is claimed.
