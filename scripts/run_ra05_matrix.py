"""Serial prospective RA-05 schedule, respecting each registered qualification gate."""

import argparse
import hashlib
import json
import os
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "reports/generated/ra-05-retailaction"
GPU = Path("D:/SmartStore_Envs/ra-gpu/Scripts/python.exe")
CPU = ROOT / ".tools/python-embed/python.exe"


def read(path):
    return json.loads(path.read_bytes())


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    args = parser.parse_args()
    if sha(REPORT / "EXPERIMENT_REGISTRY.json") != args.registry_sha:
        raise ValueError("REGISTRY_DRIFT")
    registry = read(REPORT / "EXPERIMENT_REGISTRY.json")
    for name, pin in registry["source_hashes"].items():
        if sha(ROOT / name) != pin:
            raise ValueError(f"SOURCE_DRIFT:{name}")
    evidence = REPORT / (
        "EVIDENCE/matrix-v2" if args.device == "cuda" else "EVIDENCE/matrix-cpu-v2"
    )
    evidence.mkdir(exist_ok=False)
    lease = REPORT / "GPU_WORKER_LEASE.lock"
    with lease.open("x") as stream:
        stream.write(str(os.getpid()))
    rows = []
    start = time.perf_counter()
    python = GPU if args.device == "cuda" else CPU
    prefix = "GPU_V2" if args.device == "cuda" else "CPU"

    def call(label, command):
        if time.perf_counter() - start > registry["resources"]["matrix_seconds"] + 1800:
            raise RuntimeError("ORCHESTRATOR_WALL_BUDGET")
        before = time.perf_counter()
        with (
            (evidence / (label + ".stdout.log")).open("xb") as out,
            (evidence / (label + ".stderr.log")).open("xb") as err,
        ):
            process = subprocess.Popen(
                command,
                cwd=ROOT,
                stdout=out,
                stderr=err,
                env=os.environ | {"PYTHONIOENCODING": "utf-8", "PYTHONFAULTHANDLER": "1"},
            )
            try:
                code = process.wait(timeout=1320)
            except subprocess.TimeoutExpired:
                process.kill()
                code = process.wait()
        row = {
            "label": label,
            "pid": process.pid,
            "command": list(map(str, command)),
            "exit_code": code,
            "wall_s": time.perf_counter() - before,
            "stdout": label + ".stdout.log",
            "stderr": label + ".stderr.log",
        }
        rows.append(row)
        with (evidence / "commands.jsonl").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(row) + "\n")
        print(json.dumps(row), flush=True)
        return code == 0

    def worker(phase, family, seed=1702):
        directory = {
            "smoke": f"ACTUAL_{prefix}_SMOKE",
            "smoke2": f"ACTUAL_{prefix}_SMOKE_BATCH2",
            "sanity": f"LEARNING_SANITY_{prefix}",
            "train": "TRAINING_RESULTS",
        }[phase]
        target = REPORT / directory / (family.lower().replace("_", "-") + f"-s{seed}")
        if (target / "result.json").exists():
            result = read(target / "result.json")
            if not (
                result["metadata"]["registry_sha256"] == args.registry_sha
                and result["status"] == "PASS"
                and result["device"] == args.device
                and result["checkpoint_sha256"] == sha(target / "model.pt")
            ):
                raise ValueError("EXISTING_RESULT_DRIFT")
            return True
        return call(
            f"{family.lower()}-s{seed}-{phase}",
            [
                str(python),
                "-B",
                "-X",
                "faulthandler",
                "-u",
                str(ROOT / "scripts/train_ra05_learned.py"),
                phase,
                "--family",
                family,
                "--seed",
                str(seed),
                "--registry-sha",
                args.registry_sha,
                "--device",
                args.device,
            ],
        )

    completed = []
    useful = {}
    try:
        for family in ("L1_S1", "L2_S1"):
            okay = True
            for phase in ("smoke", "smoke2", "sanity"):
                if not worker(phase, family):
                    okay = False
                    break
                if phase == "sanity":
                    result = read(
                        REPORT
                        / f"LEARNING_SANITY_{prefix}"
                        / (family.lower().replace("_", "-") + "-s1702")
                        / "result.json"
                    )
                    if not result["learning_gate_pass"]:
                        okay = False
                        break
            if not okay:
                continue
            if not worker("train", family):
                continue
            target = REPORT / "TRAINING_RESULTS" / (family.lower().replace("_", "-") + "-s1702")
            screen = read(target / "development-screen.json")
            if screen["useful_for_confirmation"]:
                useful[family] = (
                    screen["objective"],
                    -read(target / "result.json")["parameters_trainable"],
                )
        for family in sorted(useful):
            if all(worker("train", family, seed) for seed in (1703, 1704)):
                completed.append(family)
        if useful:
            winner = max(sorted(useful), key=useful.get)
            family = winner.replace("_S1", "_S2")
            if all(worker("train", family, seed) for seed in (1702, 1703, 1704)):
                completed.append(family)
        for family in completed:
            if not call(
                f"evaluate-{family.lower()}-development",
                [
                    str(CPU),
                    "-B",
                    str(ROOT / "scripts/evaluate_ra05_learned.py"),
                    "evaluate_family",
                    "--report",
                    str(REPORT),
                    "--family",
                    family,
                    "--scope",
                    "development",
                    "--registry-sha",
                    args.registry_sha,
                ],
            ):
                raise RuntimeError("DEVELOPMENT_EVALUATION_FAILED")
        if completed:
            if not call(
                "familyselection",
                [
                    str(CPU),
                    "-B",
                    str(ROOT / "scripts/evaluate_ra05_learned.py"),
                    "familyselection",
                    "--report",
                    str(REPORT),
                    "--registry-sha",
                    args.registry_sha,
                    "--completed",
                    *completed,
                ],
            ):
                raise RuntimeError("FAMILY_SELECTION_FAILED")
            for family in completed:
                for seed in registry["seeds"]:
                    if not call(
                        f"{family.lower()}-s{seed}-validation",
                        [
                            str(python),
                            "-B",
                            "-X",
                            "faulthandler",
                            "-u",
                            str(ROOT / "scripts/train_ra05_learned.py"),
                            "validation",
                            "--family",
                            family,
                            "--seed",
                            str(seed),
                            "--registry-sha",
                            args.registry_sha,
                            "--device",
                            args.device,
                        ],
                    ):
                        raise RuntimeError("VALIDATION_INFERENCE_FAILED")
                if not call(
                    f"evaluate-{family.lower()}-validation",
                    [
                        str(CPU),
                        "-B",
                        str(ROOT / "scripts/evaluate_ra05_learned.py"),
                        "evaluate_family",
                        "--report",
                        str(REPORT),
                        "--family",
                        family,
                        "--scope",
                        "validation",
                        "--registry-sha",
                        args.registry_sha,
                    ],
                ):
                    raise RuntimeError("VALIDATION_EVALUATION_FAILED")
        result = {
            "asset_class": "real",
            "registry_sha256": args.registry_sha,
            "completed_families": completed,
            "useful_S1_development_keys": useful,
            "wall_s": time.perf_counter() - start,
            "commands": rows,
            "test_used": False,
            "device": args.device,
            "one_GPU_worker_at_a_time": True,
            "script_sha256": sha(Path(__file__)),
        }
        with (evidence / "result.json").open("x", encoding="utf-8") as stream:
            json.dump(result, stream, indent=2)
        print(json.dumps({k: v for k, v in result.items() if k != "commands"}), flush=True)
    finally:
        if lease.read_text() == str(os.getpid()):
            lease.unlink()


if __name__ == "__main__":
    main()
