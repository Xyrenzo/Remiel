"""Run the evaluator's CLI inside an existing, resource-limited Docker image."""
import subprocess
import sys
from pathlib import Path


def main() -> int:
    image, *args = sys.argv[1:]
    root = Path.cwd()
    for index, arg in enumerate(args[:-1]):
        if arg in ("--trips", "--questions", "--graph", "--out", "--kb"):
            args[index + 1] = "/work/" + Path(args[index + 1]).resolve().relative_to(root).as_posix()
    cmd = ["docker", "run", "--rm", "--network", "none", "--cpus", "4", "--memory", "8g",
           "-v", f"{root}:/work", "--entrypoint", "node", image, "/app/apps/cli/src/main.ts"]
    return subprocess.run([*cmd, *args]).returncode


if __name__ == "__main__":
    raise SystemExit(main())
