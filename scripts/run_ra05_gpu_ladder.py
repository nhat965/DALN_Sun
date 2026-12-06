"""Run the RA-05 ladder serially in fresh child processes with immutable evidence."""

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

from diagnose_ra05_gpu_worker import host_memory

PYTHON = Path("D:/SmartStore_Envs/ra-gpu/Scripts/python.exe")
WORKER = Path(__file__).with_name("diagnose_ra05_gpu_worker.py")
STEPS = [*list("ABCDEFGHIJK"), "K_batch2", "K_amp", "P112", "RA04_exact", "RA04_archived", "P112_lead"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--steps", nargs="+", choices=STEPS, default=STEPS[:-3])
    parser.add_argument("--learned-module", type=Path)
    opts = parser.parse_args()
    if Path(sys.executable).resolve() != PYTHON.resolve():
        parser.error("Use the qualified isolated GPU interpreter")
    opts.out.mkdir(parents=True, exist_ok=False)
    env = os.environ | {"PYTHONFAULTHANDLER": "1", "PYTHONIOENCODING": "utf-8"}
    result = []
    for step in opts.steps:
        target = opts.out / step
        target.mkdir()
        command = [str(PYTHON), "-B", "-X", "faulthandler", "-u", str(WORKER), step, "--out", str(target)]
        if step == "P112_lead" and opts.learned_module is not None:
            command += ["--learned-module", str(opts.learned_module.resolve(strict=True))]
        headrooms = []
        for _ in range(3):
            memory = host_memory()
            headrooms.append(memory["commit_limit"] - memory["commit"])
            if headrooms[-1] >= 512 * 1024**2:
                break
            time.sleep(1)
        if max(headrooms) < 512 * 1024**2:
            row = {"step": step, "status": "RESOURCE_GUARD", "commit_headroom_bytes": headrooms, "command": command}
            result.append(row)
            with (opts.out / "summary.jsonl").open("a", encoding="utf-8") as summary:
                summary.write(json.dumps(row) + "\n")
            print(json.dumps(row), flush=True)
            break
        start = time.perf_counter()
        with (target / "stdout.jsonl").open("xb") as stdout, (target / "stderr.log").open("xb") as stderr:
            process = subprocess.Popen(command, cwd=WORKER.parent.parent, stdout=stdout, stderr=stderr, env=env)
            try:
                code = process.wait(timeout=120)
                timeout = False
            except subprocess.TimeoutExpired:
                process.kill()
                code = process.wait()
                timeout = True
        events = []
        for line in (target / "stdout.jsonl").read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        success = code == 0 and not timeout and events and events[-1].get("stage") == "PASS"
        row = {"step": step, "status": "PASS" if success else "FAIL", "pid": process.pid,
               "exit_code": code, "hex": f"0x{code & 0xFFFFFFFF:08X}", "timeout": timeout,
               "subprocess_wall_s": time.perf_counter() - start,
               "last_event": events[-1] if events else None, "command": command,
               "stdout": f"{step}/stdout.jsonl", "native_stderr": f"{step}/stderr.log"}
        result.append(row)
        with (opts.out / "summary.jsonl").open("a", encoding="utf-8") as summary:
            summary.write(json.dumps(row) + "\n")
        print(json.dumps(row), flush=True)
    return 0 if all(row["status"] == "PASS" for row in result) else 1


if __name__ == "__main__":
    sys.exit(main())
