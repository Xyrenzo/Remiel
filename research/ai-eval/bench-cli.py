"""Benchmark the actual safetrip ask entry point, including model and graph loading."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
PROBE = Path(__file__).with_name("cli-resources.mjs")


def rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def bind(path, dest, readonly=True):
    return ["--mount", f"type=bind,source={path},target={dest}" + (",readonly" if readonly else "")]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--questions", required=True, type=Path)
    parser.add_argument("--graph", default=ROOT / "data/geo/roads.geojson", type=Path)
    parser.add_argument("--trips", type=Path)
    parser.add_argument("--data", default=ROOT / "data", type=Path)
    parser.add_argument("--models", type=Path)
    parser.add_argument("--docker-image")
    parser.add_argument("--node-deps-volume", help="Linux npm ci volume when using a stock Node Docker image")
    parser.add_argument("--no-dense", action="store_true")
    parser.add_argument("--runs", type=int, default=2)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if args.runs < 1 or (args.node_deps_volume and not args.docker_image):
        parser.error("Use one or more runs and only pass --node-deps-volume with --docker-image")
    questions = rows(args.questions)
    if not questions:
        parser.error("The question batch is empty")

    result, fingerprints = [], []
    output = args.out.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="cli-bench-", dir=output.parent) as directory:
        scratch = Path(directory)
        docker = args.docker_image
        env = dict(os.environ)
        if docker:
            cmd = ["docker", "run", "--rm", "--network", "none", "--cpus", "4", "--memory", "8g",
                   *bind(args.questions.resolve(), "/input/questions.jsonl"),
                   *bind(args.graph.resolve(), "/input/roads.geojson"),
                   *bind(args.data.resolve(), "/bench-data"),
                   *bind(PROBE, "/bench-probe.mjs"),
                   *bind(scratch, "/out", readonly=False),
                   "-e", "NODE_OPTIONS=--import=/bench-probe.mjs", "-e", "REMIEL_DATA_DIR=/bench-data"]
            if args.trips:
                cmd += bind(args.trips.resolve(), "/input/trips.jsonl")
            if args.models:
                cmd += [*bind(args.models.resolve(), "/bench-models"), "-e", "REMIEL_MODELS_DIR=/bench-models"]
            if args.node_deps_volume:
                cmd += [*bind(ROOT, "/repo"), "--mount", f"type=volume,source={args.node_deps_volume},target=/repo/node_modules,readonly",
                        "-e", "REMIEL_ROOT=/repo", "--entrypoint", "node", docker, "/repo/apps/cli/src/main.ts"]
            else:
                cmd += [docker]
            cmd += ["ask", "--questions", "/input/questions.jsonl", "--graph", "/input/roads.geojson", "--out", "/out/answers.jsonl"]
            if args.trips:
                cmd += ["--trips", "/input/trips.jsonl"]
        else:
            env |= {"REMIEL_ROOT": str(ROOT), "REMIEL_DATA_DIR": str(args.data.resolve())}
            if args.models:
                env["REMIEL_MODELS_DIR"] = str(args.models.resolve())
            cmd = ["node", "--import", str(PROBE), str(ROOT / "apps/cli/src/main.ts"), "ask",
                   "--questions", str(args.questions.resolve()), "--graph", str(args.graph.resolve()),
                   "--out", str(scratch / "answers.jsonl")]
            if args.trips:
                cmd += ["--trips", str(args.trips.resolve())]
        if args.no_dense:
            cmd += ["--no-dense"]
        for _ in range(args.runs):
            started = time.perf_counter()
            run = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True,
                                 encoding="utf-8", errors="replace", timeout=900, check=False)
            seconds = time.perf_counter() - started
            if run.returncode:
                raise RuntimeError(f"safetrip ask exit {run.returncode}\n{run.stdout}\n{run.stderr}")
            answers = scratch / "answers.jsonl"
            calc = scratch / "answers.jsonl.calc.jsonl"
            answered = rows(answers)
            if [a["qid"] for a in answered] != [q["qid"] for q in questions]:
                raise RuntimeError("The CLI did not answer each question in order")
            fingerprints.append((hashlib.sha256(answers.read_bytes()).hexdigest(), hashlib.sha256(calc.read_bytes()).hexdigest()))
            probe = next((line.removeprefix("REMIEL_BENCH ") for line in run.stderr.splitlines()
                          if line.startswith("REMIEL_BENCH ")), None)
            result.append({"wall_seconds": seconds, "seconds_per_question": seconds / len(questions),
                           "process_limits": json.loads(probe) if probe else None,
                           "abstained": sum(answer["abstained"] for answer in answered),
                           "stderr": [line for line in run.stderr.splitlines() if not line.startswith("REMIEL_BENCH ")]})
    report = {"docker_image": args.docker_image, "desktop_host": not bool(args.docker_image),
              "questions": len(questions), "no_dense": args.no_dense, "runs": result,
              "repeatable_bytes": len(fingerprints) > 1 and len(set(fingerprints)) == 1,
              "input_sha256": hashlib.sha256(args.questions.read_bytes()).hexdigest(),
              "git_sha": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
              "all_runs_within_15_seconds_per_question": all(run["seconds_per_question"] <= 15 for run in result)}
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=True))


if __name__ == "__main__":
    main()
