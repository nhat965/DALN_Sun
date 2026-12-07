"""Run the registered RA-06 stability ladder with one GPU worker at a time."""

import argparse
import ctypes
import hashlib
import json
import os
import subprocess
import sys
import time
from ctypes import wintypes as w
from pathlib import Path

from diagnose_ra05_gpu_worker import host_memory
from qualify_ra06_gpu_worker import REGISTRY, SEED

ROOT = Path(__file__).resolve().parents[1]
PYTHON = Path("D:/SmartStore_Envs/ra-gpu/Scripts/python.exe")
CAP = 3 * 1024**3
HEADROOM = 512 * 1024**2
WORKER = ROOT / "scripts/qualify_ra06_gpu_worker.py"


class ProcessEntry(ctypes.Structure):
    _fields_ = [
        ("size", w.DWORD), ("usage", w.DWORD), ("pid", w.DWORD),
        ("heap", ctypes.c_size_t), ("module", w.DWORD), ("threads", w.DWORD),
        ("parent", w.DWORD), ("priority", w.LONG), ("flags", w.DWORD),
        ("exe", w.WCHAR * 260),
    ]


class ProcessMemory(ctypes.Structure):
    _fields_ = [("size", w.DWORD), ("faults", w.DWORD)] + [
        (key, ctypes.c_size_t) for key in ("peak_working", "working", "peak_quota_paged",
        "quota_paged", "peak_quota_nonpaged", "quota_nonpaged", "pagefile", "peak_pagefile", "private")
    ]


kernel = ctypes.WinDLL("kernel32", use_last_error=True)
psapi = ctypes.WinDLL("psapi", use_last_error=True)
for name, arguments, result in (
    ("CreateToolhelp32Snapshot", [w.DWORD, w.DWORD], w.HANDLE),
    ("Process32FirstW", [w.HANDLE, ctypes.POINTER(ProcessEntry)], w.BOOL),
    ("Process32NextW", [w.HANDLE, ctypes.POINTER(ProcessEntry)], w.BOOL),
    ("OpenProcess", [w.DWORD, w.BOOL, w.DWORD], w.HANDLE),
    ("CloseHandle", [w.HANDLE], w.BOOL),
    ("TerminateProcess", [w.HANDLE, w.UINT], w.BOOL),
):
    func = getattr(kernel, name)
    func.argtypes, func.restype = arguments, result
psapi.GetProcessMemoryInfo.argtypes = [w.HANDLE, ctypes.POINTER(ProcessMemory), w.DWORD]
psapi.GetProcessMemoryInfo.restype = w.BOOL


def snapshot():
    handle = kernel.CreateToolhelp32Snapshot(2, 0)
    if handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        row = ProcessEntry()
        row.size = ctypes.sizeof(row)
        more = kernel.Process32FirstW(handle, ctypes.byref(row))
        result = {}
        while more:
            result[row.pid] = {"parent": row.parent, "exe": row.exe}
            more = kernel.Process32NextW(handle, ctypes.byref(row))
        return result
    finally:
        kernel.CloseHandle(handle)


def tree(root, seen):
    processes = snapshot()
    pending = [root] + sorted(seen - {root})
    found = []
    current = set()
    while pending:
        pid = pending.pop()
        if pid not in processes or pid in current:
            continue
        current.add(pid)
        pending.extend(candidate for candidate, row in processes.items() if row["parent"] == pid)
        row = {"pid": pid, **processes[pid]}
        handle = kernel.OpenProcess(0x1000, False, pid)
        if handle:
            try:
                memory = ProcessMemory()
                memory.size = ctypes.sizeof(memory)
                if psapi.GetProcessMemoryInfo(handle, ctypes.byref(memory), memory.size):
                    row.update({key: getattr(memory, key) for key in
                                ("working", "peak_working", "private", "pagefile", "peak_pagefile")})
                else:
                    row["read_error"] = ctypes.get_last_error()
            finally:
                kernel.CloseHandle(handle)
        else:
            row["read_error"] = ctypes.get_last_error()
        found.append(row)
    seen.update(current)
    return found


def stop(rows):
    for row in rows:
        handle = kernel.OpenProcess(1, False, row["pid"])
        if handle:
            try:
                kernel.TerminateProcess(handle, 1223)
            finally:
                kernel.CloseHandle(handle)


def write(path, data):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(data, stream, indent=2)
        stream.write("\n")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def capture(argv):
    try:
        result = subprocess.run(argv, capture_output=True, text=True, errors="replace", timeout=15, check=False)
        return {"args": argv, "exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr}
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"args": argv, "error": str(exc)}


def launch(out, name, config, profile, cohort, epochs, *extra):
    target = out / name
    target.mkdir()
    argv = [str(PYTHON), "-B", "-u", "-X", "faulthandler", str(WORKER),
            "--config", str(config), "--config-sha", digest(config), "--out", str(target),
            "--profile", profile, "--cohort", cohort, "--epochs", str(epochs), *map(str, extra)]
    start = time.monotonic()
    before = host_memory()
    if before["commit_limit"] - before["commit"] < HEADROOM:
        raise RuntimeError("PRELAUNCH_HOST_COMMIT_GUARD")
    with (target / "stdout.jsonl").open("xb") as stdout, (target / "stderr.log").open("xb") as stderr, (
        target / "tree.jsonl").open("x", encoding="utf-8") as trace:
        process = subprocess.Popen(argv, cwd=ROOT, stdout=stdout, stderr=stderr,
                                   env=os.environ | {"PYTHONIOENCODING": "utf-8"})
        seen = set()
        reason = None
        try:
            while True:
                rows = tree(process.pid, seen)
                memory = host_memory()
                elapsed = time.monotonic() - start
                working = sum(row.get("working", 0) for row in rows)
                private = sum(row.get("private", 0) for row in rows)
                trace.write(json.dumps({"elapsed_s": elapsed, "tree": rows, "host": memory,
                                        "tree_working": working, "tree_private": private}) + "\n")
                trace.flush()
                exited = process.poll() is not None
                if exited and not rows:
                    break
                if working > CAP:
                    reason = "PROCESS_TREE_WORKING_SET_3GIB_BUDGET"
                elif memory["commit_limit"] - memory["commit"] < HEADROOM:
                    reason = "HOST_COMMIT_HEADROOM_GUARD"
                elif elapsed > 180:
                    reason = "WORKER_WALL_BUDGET"
                if reason:
                    stop(rows)
                    break
                time.sleep(0.20)
        except BaseException:
            stop(tree(process.pid, seen))
            raise
        finally:
            process.wait(timeout=15)
            deadline = time.monotonic() + 8
            while tree(process.pid, seen):
                if time.monotonic() > deadline:
                    raise RuntimeError(f"WORKER_TREE_REMAINS:{sorted(seen)}")
                time.sleep(0.15)
    rows = [json.loads(line) for line in (target / "stdout.jsonl").read_text(encoding="utf-8").splitlines()]
    final = rows[-1] if rows else {}
    result = {"name": name, "command": argv, "root_pid": process.pid, "tree_pids": sorted(seen),
              "tree_closed": True, "exit_code": process.returncode, "exit_hex": f"0x{process.returncode & 0xffffffff:08X}",
              "guard": reason, "wall_s": time.monotonic() - start, "before": before, "after": host_memory(),
              "last_worker_event": final,
              "passed": reason is None and process.returncode == 0 and final.get("stage") == "PASS"}
    write(target / "result.json", result)
    print(json.dumps(result), flush=True)
    return result, rows


def comparable(rows):
    keep = {"cohort_ready": ("rgb_sha256", "labels_sha256"), "model_ready": ("initial_state_sha256",),
            "optimizer_after": ("step", "sample_id", "loss"), "PASS": ("final_state_sha256",)}
    return [(row["stage"], *(row[key] for key in keep[row["stage"]]))
            for row in rows if row["stage"] in keep]


def main(out):
    ra05 = ROOT / "reports/generated/ra-05-retailaction"
    if digest(ra05 / "EXPERIMENT_REGISTRY.json") != REGISTRY:
        raise ValueError("RA05_REGISTRY_DRIFT")
    registry = json.loads((ra05 / "EXPERIMENT_REGISTRY.json").read_bytes())
    cohorts = {}
    for name in ("SANITY8", "S1"):
        path = ra05 / "TRAINING_DATA_MANIFESTS" / f"{name}.json"
        if digest(path) != registry["cohorts"][name]:
            raise ValueError(f"COHORT_DRIFT:{name}")
        cohorts[name] = json.loads(path.read_bytes())["sample_ids"]
    sanity = cohorts["SANITY8"]
    if len(sanity) != 8 or not set(sanity) <= set(cohorts["S1"]):
        raise ValueError("SANITY8_NOT_FITTING")
    ordered = sorted(set(cohorts["S1"]) - set(sanity),
                     key=lambda sid: hashlib.sha256(f"ra06-gpu-epoch64:{sid}".encode()).digest())
    out.mkdir(parents=True, exist_ok=False)
    config = out / "qualification-config.json"
    write(config, {"asset_class": "synthetic", "dataset_revision": registry["dataset_revision"],
                   "registry_sha256": REGISTRY, "cache_manifest_sha256": registry["cache_manifest_sha256"],
                   "coordinate_scope": "historical normalized-u and normalized image XY, supervised only",
                   "source_hashes": {str(path.relative_to(ROOT)).replace("\\", "/"): digest(path)
                                     for path in (WORKER, Path(__file__).resolve())},
                   "cohorts": {"sanity8": sanity, "epoch64": sanity + ordered[:56]},
                   "cohort_selection": "SANITY8 plus 56 S1-only clips by salted SHA-256",
                   "seed": SEED, "input": "paired RGB8 112x112 uint8 mmap; FP32 model; no AMP",
                   "architecture": "L1", "batch": 1, "loader_workers": 0,
                   "loss": "RA05 research_loss B + balanced presence BCE", "optimizer": "Adam RA05 sanity lr",
                   "memory_cap_bytes": CAP, "minimum_commit_headroom_bytes": HEADROOM,
                   "order": ["early32", "late32", "repeat128", "epoch64", "uninterrupted128", "resume64"]})
    smi = ["nvidia-smi", "--query-gpu=name,driver_version,memory.total,memory.used", "--format=csv"]
    gpu_procs = ["nvidia-smi", "--query-compute-apps=pid,process_name,used_gpu_memory", "--format=csv"]
    pagefile = ["powershell", "-NoProfile", "-Command",
                "Get-CimInstance Win32_PageFileUsage | Select-Object AllocatedBaseSize,CurrentUsage,PeakUsage | ConvertTo-Json -Compress"]
    write(out / "machine-before.json", {"asset_class": "real", "host": host_memory(),
                                        "gpu": capture(smi), "gpu_processes": capture(gpu_procs),
                                        "pagefile_usage_mib": capture(pagefile)})
    results = []

    def run(name, profile, cohort, epochs, *extra):
        outcome, rows = launch(out, name, config, profile, cohort, epochs, *extra)
        results.append(outcome)
        return outcome, rows

    def finish(status, **fields):
        write(out / "ladder-summary.json", {"asset_class": "real", "status": status, "workers": results,
                                          "configuration_sha256": digest(config), **fields})
        write(out / "machine-after.json", {"asset_class": "real", "host": host_memory(),
                                           "gpu": capture(smi), "gpu_processes": capture(gpu_procs),
                                           "pagefile_usage_mib": capture(pagefile)})
        return 0 if status == "PASS" else 1

    early, early_rows = run("early32", "early", "sanity8", 4)
    if early["guard"] == "HOST_COMMIT_HEADROOM_GUARD":
        return finish("PARTIAL", stop="SYSTEM_COMMIT_GUARD")
    late, late_rows = run("late32", "late", "sanity8", 4)
    equivalent = early["passed"] and late["passed"] and comparable(early_rows) == comparable(late_rows)
    if not early["passed"] or (late["passed"] and not equivalent):
        return finish("PARTIAL", stop="ORDER_REPLAY_GATE", order_replay_exact=equivalent)
    if late["guard"] == "HOST_COMMIT_HEADROOM_GUARD":
        return finish("PARTIAL", stop="SYSTEM_COMMIT_GUARD")
    for name, cohort, epochs in (("repeat128", "sanity8", 16), ("epoch64", "epoch64", 1),
                                 ("uninterrupted128", "epoch64", 2)):
        result, rows = run(name, "early", cohort, epochs)
        if not result["passed"]:
            return finish("PARTIAL", stop=name, order_replay_exact=equivalent)
    checkpoint = out / "epoch64/state.pt"
    reference = out / "uninterrupted128/state.pt"
    result, resumed = run("resume64", "early", "epoch64", 2, "--resume", checkpoint,
                          "--resume-sha", results[-2]["last_worker_event"]["checkpoint_sha256"],
                          "--compare", reference,
                          "--compare-sha", results[-1]["last_worker_event"]["checkpoint_sha256"])
    step_rows = lambda events: [(row["step"], row["sample_id"], row["loss"]) for row in events
                                if row["stage"] == "optimizer_after" and row["step"] > 64]
    exact = result["passed"] and step_rows(rows) == step_rows(resumed)
    return finish("PASS" if exact else "PARTIAL", order_replay_exact=equivalent,
                  resume_loss_and_sample_trace_exact=exact)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if Path(sys.executable).resolve() != PYTHON.resolve():
        parser.error("Use the locked isolated GPU Python")
    sys.exit(main(args.out.resolve()))
