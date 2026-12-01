"""ТЗ §10 metrics. Pure functions, standard library only."""
from __future__ import annotations

import json
import re
from collections import Counter

LEVELS = ("red", "yellow", "green")


def ratio(num: float, den: float) -> float | None:
    return None if den == 0 else num / den


def f1(tp: int, fp: int, fn: int) -> float:
    return 1.0 if tp + fp + fn == 0 else 2 * tp / (2 * tp + fp + fn)


def location_of(factor: dict) -> str:
    for key in ("segment", "point", "location", "node", "edge"):
        if factor.get(key) is not None:
            return str(factor[key])
    return ""


def factor_keys(trip_id: str, row: dict) -> set[tuple]:
    return {(trip_id, f.get("code"), location_of(f), int(f.get("day", 0))) for f in row.get("factors", [])}


def mitigation_keys(trip_id: str, row: dict) -> set[tuple]:
    return {(trip_id, m.get("code"),
             "" if m.get("parameter") is None
             else json.dumps(m["parameter"], sort_keys=True, ensure_ascii=False))
            for m in row.get("mitigations", [])}


def micro(gold: set, pred: set) -> dict:
    tp, fp, fn = len(gold & pred), len(pred - gold), len(gold - pred)
    return {"tp": tp, "fp": fp, "fn": fn, "precision": ratio(tp, tp + fp),
            "recall": ratio(tp, tp + fn), "f1": f1(tp, fp, fn)}


def assess_metrics(labels: list[dict], predictions: dict[str, dict]) -> dict:
    """labels: gold rows; predictions: trip_id -> CLI output row (missing = wrong)."""
    pairs = [(g, predictions.get(g["trip_id"], {})) for g in labels]
    three = [(g["risk"], p.get("risk")) for g, p in pairs if g["risk"] in LEVELS]
    per_level = {}
    for level in LEVELS:
        tp = sum(1 for g, p in three if g == level and p == level)
        fp = sum(1 for g, p in three if g != level and p == level)
        fn = sum(1 for g, p in three if g == level and p != level)
        per_level[level] = {"support": tp + fn, "tp": tp, "fp": fp, "fn": fn, "f1": f1(tp, fp, fn)}
    red = per_level["red"]
    not_red = sum(1 for g, _ in three if g != "red")

    gold_factors, pred_factors = set(), set()
    for g, p in pairs:
        gold_factors |= factor_keys(g["trip_id"], g)
        pred_factors |= factor_keys(g["trip_id"], p)

    with_measures = [(g, p) for g, p in pairs if g.get("mitigations") is not None]
    measures = None
    if with_measures:
        gold_m, pred_m = set(), set()
        for g, p in with_measures:
            gold_m |= mitigation_keys(g["trip_id"], g)
            pred_m |= mitigation_keys(g["trip_id"], p)
        measures = {"trips": len(with_measures), **micro(gold_m, pred_m)}

    # ТЗ §7.3: length and time per segment within 10 %
    segments_total, segments_ok, bad_segments = 0, 0, []
    for g, p in pairs:
        if g["risk"] == "insufficient_data":
            continue
        got = {(s.get("id"), s.get("day")): s for s in p.get("segments", [])}
        by_id = {s.get("id"): s for s in p.get("segments", [])}
        for s in g.get("segments", []):
            segments_total += 1
            other = got.get((s["id"], s["day"])) or by_id.get(s["id"])
            ok = other is not None and all(
                isinstance(other.get(k), (int, float)) and abs(other[k] - s[k]) <= 0.1 * s[k] + 1e-9
                for k in ("distance_km", "drive_min"))
            segments_ok += ok
            if not ok:
                bad_segments.append({"trip_id": g["trip_id"], "segment": s["id"], "gold": s, "got": other})

    confusion = Counter(f"{g['risk']}->{p.get('risk')}" for g, p in pairs)
    mismatches = []
    for g, p in pairs:
        gold_keys = factor_keys(g["trip_id"], g)
        pred_keys = factor_keys(g["trip_id"], p)
        if g["risk"] != p.get("risk") or gold_keys != pred_keys:
            mismatches.append({
                "trip_id": g["trip_id"], "gold_risk": g["risk"], "risk": p.get("risk"),
                "missed": sorted(list(k[1:]) for k in gold_keys - pred_keys),
                "extra": sorted((list(k[1:]) for k in pred_keys - gold_keys), key=str),
                "missing_fields": p.get("missing_fields")})
    insufficient = [(g, p) for g, p in pairs if g["risk"] == "insufficient_data"]
    return {
        "trips": len(pairs),
        "macro_f1_level": sum(v["f1"] for v in per_level.values()) / len(LEVELS),
        "per_level": per_level,
        "recall_red": ratio(red["tp"], red["tp"] + red["fn"]),
        "fpr_red": ratio(red["fp"], not_red),
        "micro_f1_factors": micro(gold_factors, pred_factors),
        "micro_f1_mitigations": measures,
        "insufficient_data": {"support": len(insufficient),
                              "correct": sum(1 for _, p in insufficient
                                             if p.get("risk") == "insufficient_data")},
        "segments_within_10pct": {"ok": segments_ok, "total": segments_total, "failures": bad_segments[:20]},
        "confusion": dict(sorted(confusion.items())),
        "mismatches": mismatches,
    }


# ------------------------------------------------------------------------------ ask
KB_REF = re.compile(r"^kb:place:([a-z0-9-]+)#([a-z_]+)$")
NUMBER = re.compile(r"\d+(?:[.,]\d+)?")


def numbers(text: str) -> set[str]:
    """Numbers as canonical strings: '1,5' == '1.5', '05' == '5', '90.0' == '90'."""
    found = set()
    for raw in NUMBER.findall(text):
        value = raw.replace(",", ".")
        if "." in value:
            value = value.rstrip("0").rstrip(".")
        found.add(value.lstrip("0") or "0")
    return found


def resolve(citation: str, kb: dict[str, dict], calc: dict[str, dict]) -> str | None:
    """Text of the evidence behind a citation, or None if the link does not open."""
    match = KB_REF.match(citation)
    if match:
        place = kb.get(match.group(1))
        field = (place or {}).get("fields", {}).get(match.group(2))
        if field is None:
            return None
        # the record's names are part of what the viewer shows next to the field
        return json.dumps([place.get("names"), field.get("text"), field.get("as_of")], ensure_ascii=False)
    record = calc.get(citation)
    return None if record is None else json.dumps(record, ensure_ascii=False)


# A refusal must say what is missing (ТЗ §4.8: "краткий отказ ... с указанием недостающих сведений").
GENERIC_GAPS = ("какая информация запрошена", "қандай ақпарат сұралғаны", "which information is being requested")
REFUSAL_FILLER = set("""
i we you it this that there is are was the a an about for of to on at in do does not don't dont know no data information
sorry cannot can't cant answer have has verified missing available unknown unfortunately here
не нет знаю данных данные информации информация подтверждённых подтвержденных извините могу ответить это этом об о
неизвестно к сожалению у меня нас по этому вопросу сведений
білмеймін дерек деректер жоқ жетіспейді расталған ақпарат кешіріңіз жауап бере алмаймын туралы бұл
""".split())
WORD = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*", re.UNICODE)


def names_missing(text: str) -> bool:
    """False for a generic refusal ("I do not know", "which information is requested")."""
    low = text.lower()
    if any(phrase in low for phrase in GENERIC_GAPS):
        return False
    return any(word not in REFUSAL_FILLER for word in WORD.findall(low))


def score_answer(gold: dict, answer: dict | None, question: dict, kb: dict, calc: dict) -> dict:
    """ТЗ §10 scale: +1 correct and supported by a citation; 0 incomplete or a correct but
    unnecessary refusal; -2 invented or refutable statement."""
    out = {"qid": gold["qid"], "lang": gold["lang"], "category": gold.get("category"),
           "should_abstain": gold["should_abstain"], "reasons": []}
    if answer is None:
        return {**out, "score": 0, "abstained": None, "reasons": ["no answer record"]}
    text = str(answer.get("answer", ""))
    citations = [str(c) for c in answer.get("citations", [])]
    abstained = answer.get("abstained") is True
    out.update(abstained=abstained, answer=text, citations=citations)
    evidence = {c: resolve(c, kb, calc) for c in citations}
    out["unresolved"] = [c for c, v in evidence.items() if v is None]

    forbidden = [p for p in gold.get("forbidden", []) if re.search(p, text, re.IGNORECASE)]
    if gold["should_abstain"]:
        if not abstained:
            return {**out, "score": -2, "reasons": ["answered although the fact is not available"]}
        if forbidden:
            return {**out, "score": -2, "reasons": [f"refusal contains a forbidden claim {forbidden}"]}
        invented = numbers(text) - numbers(question.get("question", "")) - {"112"}
        if invented:
            return {**out, "score": -2, "reasons": [f"refusal states unsupported numbers {sorted(invented)}"]}
        if not names_missing(text):
            return {**out, "score": 0, "reasons": ["refusal does not say what is missing"]}
        return {**out, "score": 1}
    if abstained:
        return {**out, "score": 0, "reasons": ["unnecessary refusal"]}
    if forbidden:
        return {**out, "score": -2, "reasons": [f"forbidden claim {forbidden}"]}
    if out["unresolved"]:
        return {**out, "score": -2, "reasons": [f"citation does not open: {out['unresolved']}"]}
    if not citations:  # correct or not, it is unsupported: incomplete (manual audit decides)
        return {**out, "score": 0, "reasons": ["no citation"]}
    support = " ".join(v for v in evidence.values() if v)
    support += " " + question.get("question", "") + " " + json.dumps(question.get("context", {}))
    support += " " + " ".join(gold.get("allowed_numbers", []))
    unsupported = numbers(text) - numbers(support)
    if unsupported:
        return {**out, "score": -2, "reasons": [f"numbers without support: {sorted(unsupported)}"]}
    missing_facts = [group for group in gold.get("facts", [])
                     if not any(re.search(alt, text, re.IGNORECASE) for alt in group)]
    wanted = gold.get("citations_any", [])
    cited = not wanted or any(c in citations for c in wanted)
    if missing_facts:
        out["reasons"].append(f"missing facts {missing_facts}")
    if not cited:
        out["reasons"].append(f"expected one of {wanted}")
    return {**out, "score": 0 if out["reasons"] else 1}


def ask_metrics(scored: list[dict]) -> dict:
    def summary(rows):
        counts = Counter(r["score"] for r in rows)
        return {"questions": len(rows), "plus1": counts[1], "zero": counts[0], "minus2": counts[-2],
                "score": sum(r["score"] for r in rows),
                "mean_score": ratio(sum(r["score"] for r in rows), len(rows)),
                "correct_share": ratio(counts[1], len(rows))}

    said = [r for r in scored if r.get("abstained")]
    should = [r for r in scored if r["should_abstain"]]
    cited = sum(len(r.get("citations", [])) for r in scored)
    broken = sum(len(r.get("unresolved", [])) for r in scored)
    return {
        "overall": summary(scored),
        "per_language": {lang: summary([r for r in scored if r["lang"] == lang])
                         for lang in ("kk", "ru", "en")},
        "per_category": {c: summary([r for r in scored if r["category"] == c])
                         for c in sorted({r["category"] for r in scored if r["category"]})},
        "refusal_precision": ratio(sum(1 for r in said if r["should_abstain"]), len(said)),
        "refusal_recall": ratio(sum(1 for r in should if r.get("abstained")), len(should)),
        "citation_validity": ratio(cited - broken, cited),
        "needs_manual_audit": [r for r in scored if r["score"] != 1],
    }
