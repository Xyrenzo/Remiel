#!/usr/bin/env python3
"""ТЗ §10 evaluation of the `safetrip` CLI as a black box.

    python tools/eval/evaluate.py --split val                    # CLI from apps/cli
    python tools/eval/evaluate.py --split val --kb data/kb/places.jsonl
    python tools/eval/evaluate.py --split val --oracle           # self-check of the harness
    python tools/eval/evaluate.py --split dev                    # development questions (tuned on)

Splits (ТЗ §6.3, since 2026-12-01): `val` is frozen and never used for tuning: the questions are the former
held-out test, the trips are the assess validation frozen on 2026-11-29 (data/manifests/val_freeze.json).
`dev` holds the former val questions, which the assistant was tuned on. `train` is unchanged.

Every split is run twice and checked for byte-identical outputs. Latency is the wall time of the whole batch divided by the number of
records (ТЗ §7.2). With --cli for a container, pass --workdir inside the mounted repo.
Automatic ask scoring is a screening step: every score other than +1 is listed under
needs_manual_audit.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shlex
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / "data"
sys.path.insert(0, str(HERE))
from metrics import ask_metrics, assess_metrics, score_answer  # noqa: E402

LIMITS_S = {"assess": 5.0, "ask": 15.0}


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(path: Path, rows) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows),
                    encoding="utf-8", newline="\n")


def cli_command(value: str | None) -> list[str] | None:
    value = value or os.environ.get("SAFETRIP_CLI")
    if value:
        return json.loads(value) if value.lstrip().startswith("[") else shlex.split(value)
    package = ROOT / "apps" / "cli" / "package.json"
    if package.exists():
        binary = json.loads(package.read_text(encoding="utf-8")).get("bin")
        relative = binary if isinstance(binary, str) else (binary or {}).get("safetrip")
        if relative and (package.parent / relative).exists():
            return ["node", str(package.parent / relative)]
    return None


def graph_path(name: str, region: str | None) -> Path | None:
    if name == "synthetic":
        return DATA / "trips_graphs" / "synthetic.geojson"
    if region:
        return Path(region)
    candidate = DATA / "geo" / "roads.geojson"
    return candidate if candidate.exists() else None


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_cli(cli: list[str], command: str, flag: str, source: Path, graph: Path | None,
            workdir: Path, extra_args: tuple[str, ...] = (), *, attempts: int = 2) -> dict:
    outputs, seconds, errors, diagnostics = [], [], [], []
    for attempt in range(1, attempts + 1):
        out = workdir / f"{source.stem}.{command}.{attempt}.jsonl"
        argv = [*cli, command, flag, str(source)]
        if graph:
            argv += ["--graph", str(graph)]
        argv += ["--out", str(out), *extra_args]
        started = time.perf_counter()
        process = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8",
                                 errors="replace", timeout=3600)
        seconds.append(time.perf_counter() - started)
        diagnostics.append(process.stderr.strip()[-1500:])
        if process.returncode != 0 or not out.exists():
            errors.append(f"exit {process.returncode}: {process.stderr[-1500:]}")
            break
        outputs.append(out)
    sidecars = [out.with_name(out.name + ".calc.jsonl") for out in outputs]
    calc = {r["ref"]: r for r in read_jsonl(sidecars[0])} if sidecars and sidecars[0].exists() else {}
    return {
        "rows": read_jsonl(outputs[0]) if outputs else [],
        "calc": calc,
        "seconds": seconds,
        "reproducible": (len(outputs) == 2 and outputs[0].read_bytes() == outputs[1].read_bytes())
        if attempts == 2 else None,
        "calc_reproducible": (len(sidecars) == 2 and all(path.is_file() for path in sidecars)
                              and sidecars[0].read_bytes() == sidecars[1].read_bytes())
        if attempts == 2 else None,
        "errors": errors,
        "stderr": diagnostics,
        "output": outputs[0] if outputs else None,
        "sha256": [sha256(out) for out in outputs],
    }


def write_artifacts(directory: Path, name: str, rows, calculations) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    write_jsonl(directory / name, rows)
    write_jsonl(directory / f"{name}.calc.jsonl", calculations)


def evaluate_assess(split: str, cli: list[str] | None, region: str | None, work: Path,
                    artifacts: Path | None) -> dict | None:
    inputs, gold = DATA / f"trips_{split}.jsonl", DATA / "trips_labels" / f"{split}.labels.jsonl"
    if not inputs.exists() or not gold.exists():
        return None
    trips = {t["trip_id"]: t for t in read_jsonl(inputs)}
    labels = read_jsonl(gold)
    predictions, calculations, runs = {}, {}, []
    for name in sorted({l["graph"] for l in labels}):
        group = [l for l in labels if l["graph"] == name]
        graph = graph_path(name, region)
        if graph is None or not graph.is_file():
            raise SystemExit(f"Missing graph for {name}: run node tools/data/geo/materialize.ts")
        source = work / f"trips_{split}_{name}.jsonl"
        write_jsonl(source, (trips[l["trip_id"]] for l in group))
        if cli is None:  # harness self-check: the oracle stands in for the CLI
            sys.path.insert(0, str(ROOT / "tools" / "oracle"))
            from decimal import Decimal
            from oracle import Graph, assess
            loaded = Graph.load(graph)
            rows = [assess(json.loads(line, parse_float=Decimal), loaded)
                    for line in source.read_text(encoding="utf-8").splitlines()]
            run = {"rows": rows, "seconds": [], "reproducible": None, "errors": []}
        else:
            run = run_cli(cli, "assess", "--trips", source, graph, work)
            calculations.update(run["calc"])
        predictions.update({r.get("trip_id"): r for r in run["rows"]})
        duplicates = len(run["rows"]) - len({r.get("trip_id") for r in run["rows"]})
        runs.append({"graph": name, "records": len(group), "outputs": len(run["rows"]),
                     "duplicate_ids": duplicates, "seconds": run["seconds"],
                     "reproducible": run["reproducible"], "errors": run["errors"],
                     "calc_reproducible": run.get("calc_reproducible"),
                     "output_sha256": run.get("sha256"), "graph_sha256": sha256(graph)})
    result = assess_metrics(labels, predictions)
    if artifacts and cli and predictions.keys() == trips.keys():
        write_artifacts(artifacts, f"assess_{split}.jsonl",
                        (predictions[trip_id] for trip_id in trips), calculations.values())
    result["runs"] = runs
    result["timing"] = timing(runs, "assess")
    result["inputs_sha256"] = {"trips": sha256(inputs), "labels": sha256(gold)}
    return result


def timing(runs: list[dict], command: str) -> dict | None:
    measured = [r for r in runs if r["seconds"]]
    if not measured:
        return None
    total = sum(max(r["seconds"]) for r in measured)
    records = sum(r["records"] for r in measured)
    per_record = total / records
    worst_batch = max(max(r["seconds"]) / r["records"] for r in measured)
    sample = "slower of two runs" if any(len(r["seconds"]) > 1 for r in measured) else "one run"
    return {"seconds_per_record": round(per_record, 4), "worst_batch_seconds_per_record": round(worst_batch, 4),
            "limit_s": LIMITS_S[command], "within_limit": worst_batch <= LIMITS_S[command],
            "note": f"{sample}; whole batch wall time / records, on this machine (not the 4-CPU "
                    "container unless --cli runs it)"}


def evaluate_ask(split: str, cli: list[str] | None, region: str | None, work: Path,
                 answers: str | None, kb_path: Path, lexical: bool,
                 artifacts: Path | None) -> dict | None:
    inputs, gold_path = DATA / f"qa_{split}.jsonl", DATA / "qa_labels" / f"{split}.gold.jsonl"
    if not inputs.exists() or not gold_path.exists() or (cli is None and not answers):
        return None
    questions = {q["qid"]: q for q in read_jsonl(inputs)}
    gold = read_jsonl(gold_path)
    if not kb_path.is_file():
        raise SystemExit("Missing knowledge base: pass the pinned places.jsonl with --kb")
    kb = {p["id"]: p for p in read_jsonl(kb_path)}
    predictions, calculations, scored, runs = {}, {}, [], []
    for name in sorted({g.get("graph", "region") for g in gold}):
        group = [g for g in gold if g.get("graph", "region") == name]
        if answers:
            rows = {r["qid"]: r for r in read_jsonl(Path(answers))}
            side = Path(answers + ".calc.jsonl")
            calc = {r["ref"]: r for r in read_jsonl(side)} if side.exists() else {}
        else:
            folder = work / f"ask_{split}_{name}"
            folder.mkdir(exist_ok=True)
            source = folder / "qa.jsonl"
            write_jsonl(source, (questions[g["qid"]] for g in group))
            graph = graph_path(name, region)
            if graph is None or not graph.is_file():
                raise SystemExit(f"Missing graph for {name}: run node tools/data/geo/materialize.ts")
            # Only the matching split is passed for trip-aware scenarios: its labelled trips and the unlabelled
            # trips that exist only as context for its questions (trips_<split>_context.jsonl).
            trip_file = folder / "trips.jsonl"
            trip_ids = {questions[g["qid"]].get("context", {}).get("trip_id") for g in group} - {None}
            sources = [DATA / f"trips_{split}.jsonl", DATA / f"trips_{split}_context.jsonl"]
            trips = ([trip for source in sources if source.is_file() for trip in read_jsonl(source)
                      if trip["trip_id"] in trip_ids] if trip_ids else [])
            if len(trips) != len(trip_ids):
                raise SystemExit(f"Ask data references a trip outside {split}")
            write_jsonl(trip_file, trips)
            argv = ("--trips", str(trip_file), "--kb", str(kb_path))
            if lexical:
                argv += ("--no-dense",)
            run = run_cli(cli, "ask", "--questions", source, graph, folder, argv, attempts=2)
            rows = {r.get("qid"): r for r in run["rows"]}
            calc = run["calc"]
            runs.append({"graph": name, "records": len(group), "outputs": len(run["rows"]),
                         "duplicate_ids": len(run["rows"]) - len(rows),
                         "seconds": run["seconds"], "reproducible": run["reproducible"],
                         "calc_reproducible": run["calc_reproducible"],
                         "output_sha256": run["sha256"], "graph_sha256": sha256(graph),
                         "errors": run["errors"], "stderr": run["stderr"]})
        predictions.update(rows)
        calculations.update(calc)
        scored += [score_answer(g, rows.get(g["qid"]), questions[g["qid"]], kb, calc) for g in group]
    if artifacts and predictions.keys() == questions.keys():
        write_artifacts(artifacts, f"answers_{split}.jsonl",
                        (predictions[qid] for qid in questions), calculations.values())
    result = ask_metrics(scored)
    result["runs"] = runs
    result["timing"] = timing(runs, "ask")
    result["scoring"] = "automatic screening; entries in needs_manual_audit require a manual check"
    result["inputs_sha256"] = {"questions": sha256(inputs), "gold": sha256(gold_path),
                               "kb": sha256(kb_path) if kb_path.exists() else None}
    return result


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout.strip()


def kb_for_run(split: str, work: Path) -> Path:
    path = DATA / "kb" / "places.jsonl"
    manifest = DATA / "manifests" / f"{split}_freeze.json"
    if not manifest.is_file():
        return path
    pinned = json.loads(manifest.read_text(encoding="utf-8"))["kb"]
    if path.is_file() and sha256(path) == pinned["sha256"]:
        return path
    snapshot = HERE / "snapshots" / f"{split}_kb_places.jsonl"
    if snapshot.is_file() and sha256(snapshot) == pinned["sha256"]:
        return snapshot
    source = subprocess.run(["git", "show", f"{pinned['commit']}:{pinned['path']}"],
                            cwd=ROOT, capture_output=True)
    if source.returncode or hashlib.sha256(source.stdout).hexdigest() != pinned["sha256"]:
        raise SystemExit("Pinned KB is missing or changed. Supply the desired snapshot with --kb.")
    path = work / "pinned-kb.jsonl"
    path.write_bytes(source.stdout)
    return path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=["train", "dev", "val"], default="val")
    parser.add_argument("--cli", help="command as a JSON array or a shell-like string")
    parser.add_argument("--oracle", action="store_true", help="self-check: score the oracle itself")
    parser.add_argument("--region-graph")
    parser.add_argument("--answers", help="score an existing answers.jsonl instead of running ask")
    parser.add_argument("--kb", type=Path, help="alternate KB; val defaults to its frozen snapshot")
    parser.add_argument("--lexical", action="store_true", help="pass --no-dense for the keyword baseline")
    parser.add_argument("--skip", choices=["assess", "ask"])
    parser.add_argument("--workdir", help="keep inputs/outputs here (needed for containers)")
    parser.add_argument("--out", help="result file (default tools/eval/results/<split>.json)")
    parser.add_argument("--artifacts-dir", type=Path, help="write combined output records and calc sidecars")
    args = parser.parse_args()

    cli = None if args.oracle else cli_command(args.cli)
    if cli is None and not args.oracle and not args.answers:
        print("no CLI: set --cli / SAFETRIP_CLI, or publish apps/cli", file=sys.stderr)
        return 2
    work = Path(args.workdir) if args.workdir else Path(tempfile.mkdtemp(prefix="safetrip-eval-"))
    work.mkdir(parents=True, exist_ok=True)
    check_ask = args.skip != "ask" and (cli is not None or args.answers)
    kb = (args.kb or kb_for_run(args.split, work)) if check_ask else None
    report = {
        "split": args.split,
        "predictor": "oracle self-check" if args.oracle else " ".join(cli or ["(answers file)"]),
        "git_sha": git("rev-parse", "HEAD"),
        "git_dirty": bool(git("status", "--porcelain")),
        "generated_at": datetime.now(timezone(timedelta(hours=5))).isoformat(timespec="seconds"),
        "note": "Team-authored scenarios on synthetic and real road graphs, and sourced QA. "
                "Travel conditions are scenario inputs.",
        "assess": None if args.skip == "assess" else evaluate_assess(
            args.split, cli, args.region_graph, work, args.artifacts_dir),
        "ask": None if kb is None else evaluate_ask(
            args.split, cli, args.region_graph, work, args.answers, kb, args.lexical, args.artifacts_dir),
    }
    report_dir = HERE / "results"
    out = Path(args.out) if args.out else report_dir / (
        f"{args.split}{'.oracle-selfcheck' if args.oracle else ''}.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    a = report["assess"]
    if a:
        factors, measures = a["micro_f1_factors"], a["micro_f1_mitigations"]
        print(f"assess [{args.split}] trips={a['trips']} macro-F1(level)={a['macro_f1_level']:.4f} "
              f"micro-F1(factors)={factors['f1']:.4f} (tp={factors['tp']} fp={factors['fp']} fn={factors['fn']}) "
              f"micro-F1(mitigations)={'n/a' if not measures else format(measures['f1'], '.4f')} "
              f"recall(red)={a['recall_red']} FPR(red)={a['fpr_red']}")
        print(f"  insufficient_data {a['insufficient_data']}  segments<=10% "
              f"{a['segments_within_10pct']['ok']}/{a['segments_within_10pct']['total']}  "
              f"mismatching trips {len(a['mismatches'])}")
        for run in a["runs"]:
            print(f"  run {run['graph']}: {run['outputs']}/{run['records']} outputs, "
                  f"reproducible={run['reproducible']} {run['errors'][:1]}")
        print("  timing", a["timing"] and a["timing"]["worst_batch_seconds_per_record"], "s/trip (worst batch)")
    q = report["ask"]
    if q:
        for lang, row in q["per_language"].items():
            print(f"ask [{args.split}] {lang}: n={row['questions']} +1={row['plus1']} 0={row['zero']} "
                  f"-2={row['minus2']} mean={row['mean_score']}")
        print(f"  refusal P/R {q['refusal_precision']}/{q['refusal_recall']} "
              f"citation validity {q['citation_validity']} timing {q['timing']}")
    print("report:", out)
    runs = [run for section in (a, q) if section for run in section["runs"]]
    return int(any(run["errors"] or run.get("duplicate_ids") or run["outputs"] != run["records"]
                   or run["reproducible"] is False or run.get("calc_reproducible") is False
                   for run in runs))


if __name__ == "__main__":
    raise SystemExit(main())
