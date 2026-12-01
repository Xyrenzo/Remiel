"""Freeze the validation inputs by SHA-256 (ТЗ §6.3: fixed before final measurements, never tuned on).

The original freeze (`frozen_at`, `files`) is never rewritten. A later intentional change of the
evaluation environment is appended to `repins` with its time, reason, evidence and new hashes.
Only the road graph and mitigations.csv can be re-pinned; questions, gold, trips and labels cannot.

`origin` (optional) records where a file came from: its earlier path and the archived freeze manifest that
pinned it. `--check` also verifies that each such file still has the hash that manifest recorded, so a
renamed split can be traced to its first freeze.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from collections import Counter
from datetime import datetime
from pathlib import Path

from make_datasets import DATA, ROOT
from oracle.sun import UTC5

VAL_PATHS = (
    "data/qa_val.jsonl",
    "data/qa_labels/val.gold.jsonl",
    "data/trips_val.jsonl",
    "data/trips_labels/val.labels.jsonl",
    "data/trips_val_context.jsonl",
    "data/trips_graphs/synthetic.geojson",
    "data/geo/roads.geojson",
    "data/mitigations.csv",
)
RECORD_KEYS = ("freeze_version", "frozen_at", "files", "kb", "questions_by_language", "unanswerable")
KB = "data/kb/places.jsonl"
REPINNABLE = frozenset({"data/geo/roads.geojson", "data/mitigations.csv"})
# Committed copies of pinned KB snapshots, so a clone without the development history can verify them.
KB_SNAPSHOTS = {"val": "tools/eval/snapshots/val_kb_places.jsonl"}


def sha(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def kb_blob(commit, split=None, pinned_sha=None):
    if pinned_sha:
        for name in (KB, KB_SNAPSHOTS.get(split)):
            if name and (ROOT / name).is_file() and sha(ROOT / name) == pinned_sha:
                return (ROOT / name).read_bytes()
    return subprocess.check_output(["git", "show", f"{commit}:{KB}"], cwd=ROOT)


def effective_files(frozen):
    """Original hashes with the documented re-pins applied in order."""
    files = dict(frozen["files"])
    for repin in frozen.get("repins", []):
        missing = [key for key in ("pinned_at", "reason", "evidence", "files") if not repin.get(key)]
        if missing:
            raise ValueError(f"re-pin without {', '.join(missing)}")
        refused = sorted(set(repin["files"]) - (REPINNABLE & set(files)))
        if refused:
            raise ValueError(f"these files cannot be re-pinned: {', '.join(refused)}")
        files.update(repin["files"])
    return files


def check_origin(frozen):
    """Each file listed in `origin` must still have the hash its archived freeze recorded."""
    problems = []
    for path, source in frozen.get("origin", {}).items():
        archived = json.loads((ROOT / source["manifest"]).read_text(encoding="utf-8"))
        recorded = effective_files(archived).get(source["path"])
        if recorded is None:
            problems.append(f"{path}: {source['path']} is not in {source['manifest']}")
        elif sha(ROOT / path) != recorded:
            problems.append(f"{path}: hash differs from {source['path']} in {source['manifest']}")
    return problems


def record(commit, split, paths, pinned_sha=None, version=1):
    gold = [json.loads(line) for line in (DATA / f"qa_labels/{split}.gold.jsonl")
            .read_text(encoding="utf-8").splitlines()]
    return {
        "freeze_version": version,
        "frozen_at": datetime.now(UTC5).isoformat(timespec="seconds"),
        "files": {path: sha(ROOT / path) for path in paths},
        "kb": {"path": KB, "commit": commit, "sha256": hashlib.sha256(kb_blob(commit, split, pinned_sha)).hexdigest()},
        "questions_by_language": dict(sorted(Counter(row["lang"] for row in gold).items())),
        "unanswerable": sum(row["should_abstain"] for row in gold),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=("val",), default="val")
    parser.add_argument("--kb-commit", help="pin the KB used for gold; required to create a freeze")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    manifest = DATA / "manifests" / f"{args.split}_freeze.json"
    paths = VAL_PATHS
    if args.check:
        frozen = json.loads(manifest.read_text(encoding="utf-8"))
        expected = {key: value for key, value in frozen.items() if key in RECORD_KEYS}
        expected["files"] = effective_files(frozen)
        current = record(frozen["kb"]["commit"], args.split, paths, frozen["kb"]["sha256"], frozen["freeze_version"])
        current["frozen_at"] = frozen["frozen_at"]
        if current != expected:
            for path in paths:
                if current["files"][path] != expected["files"].get(path):
                    print("changed:", path)
            for key in ("kb", "questions_by_language", "unanswerable"):
                if current[key] != expected[key]:
                    print("changed:", key)
            return 1
        problems = check_origin(frozen)
        if problems:
            print("\n".join(problems))
            return 1
        repins = frozen.get("repins", [])
        note = f"; {len(repins)} documented re-pin(s), last {repins[-1]['pinned_at']}" if repins else ""
        traced = f"; {len(frozen.get('origin', {}))} file(s) traced to earlier freezes" if frozen.get("origin") else ""
        print(f"Verified {len(paths)} files and pinned KB from {frozen['frozen_at']}{note}{traced}")
        return 0
    if not args.kb_commit:
        parser.error("--kb-commit is required to create the freeze")
    commit = subprocess.check_output(["git", "rev-parse", args.kb_commit], cwd=ROOT, text=True).strip()
    frozen = record(commit, args.split, paths)
    with manifest.open("x", encoding="utf-8", newline="\n") as handle:
        json.dump(frozen, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(manifest.relative_to(ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
