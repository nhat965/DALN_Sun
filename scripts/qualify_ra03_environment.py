"""Measure synthetic forward/backward and qualify the local Python and CUDA runtime."""

import argparse
import ctypes
import hashlib
import importlib.metadata
import json
import os
import platform
import subprocess
import sys
import time
from pathlib import Path

PROBE = {
    "asset_class": "synthetic",
    "seed": 1702,
    "threads": 2,
    "batch_size": 32,
    "input_width": 1154,
    "hidden_width": 64,
    "output_width": 50,
    "warmup_steps": 10,
    "measured_steps": 100,
}


def nvidia_inventory():
    try:
        result = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,driver_version,memory.total,compute_cap", "--format=csv,noheader"],
            capture_output=True, text=True, check=False, timeout=10,
        )
    except (OSError, subprocess.SubprocessError) as error:
        return {"status": "UNAVAILABLE", "reason": str(error)}
    if result.returncode:
        return {"status": "UNAVAILABLE", "exit_code": result.returncode, "reason": result.stderr.strip()}
    return {"status": "AVAILABLE", "rows": [
        dict(zip(("name", "driver", "vram", "compute_capability"), (cell.strip() for cell in line.split(",")), strict=True))
        for line in result.stdout.strip().splitlines()
    ]}


def physically_installed_bytes():
    if sys.platform == "win32":
        kib = ctypes.c_ulonglong()
        if ctypes.windll.kernel32.GetPhysicallyInstalledSystemMemory(ctypes.byref(kib)):
            return kib.value * 1024
    return None


def dependency_lock():
    packages = {}
    for name in ("torch", "numpy", "opencv-python-headless", "pytest", "filelock", "fsspec", "jinja2",
                 "networkx", "sympy", "mpmath", "typing-extensions", "setuptools", "markupsafe"):
        try:
            package = importlib.metadata.distribution(name)
        except importlib.metadata.PackageNotFoundError:
            continue
        manifest = package.read_text("RECORD")
        packages[name] = {"version": package.version, "installed_record_sha256":
                          hashlib.sha256(manifest.encode()).hexdigest() if manifest is not None else None}
    return packages


def measure(torch, device, features, target, initial):
    shape = PROBE
    model = torch.nn.Sequential(
        torch.nn.Linear(shape["input_width"], shape["hidden_width"]),
        torch.nn.GELU(),
        torch.nn.Linear(shape["hidden_width"], shape["output_width"]),
    ).to(device)
    model.load_state_dict(initial)
    actual = features.to(device)
    expected = target.to(device)

    def sync():
        if device == "cuda":
            torch.cuda.synchronize()

    def step():
        model.zero_grad(set_to_none=True)
        output = model(actual)
        loss = torch.nn.functional.mse_loss(output, expected)
        loss.backward()
        return loss

    for _ in range(shape["warmup_steps"]):
        step()
    sync()
    if device == "cuda":
        torch.cuda.reset_peak_memory_stats()
    start = time.perf_counter()
    for _ in range(shape["measured_steps"]):
        loss = step()
    sync()
    elapsed = time.perf_counter() - start
    assert torch.isfinite(loss).item() and all(torch.isfinite(p.grad).all().item() for p in model.parameters())
    return {
        "status": "PASS",
        "device": device,
        "allocation_bytes": actual.nelement() * actual.element_size() + expected.nelement() * expected.element_size(),
        "parameters": sum(p.nelement() for p in model.parameters()),
        "loss": float(loss.item()),
        "gradient_l1": sum(float(p.grad.abs().sum().item()) for p in model.parameters()),
        "forward_backward_seconds": elapsed,
        "synthetic_rows_per_second": shape["batch_size"] * shape["measured_steps"] / elapsed,
        "peak_cuda_allocated_bytes": torch.cuda.max_memory_allocated() if device == "cuda" else None,
        "peak_cuda_reserved_bytes": torch.cuda.max_memory_reserved() if device == "cuda" else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    assert not args.out.exists(), "Fresh environment output required"

    import torch

    torch.set_num_threads(PROBE["threads"])
    generator = torch.Generator().manual_seed(PROBE["seed"])
    torch.manual_seed(PROBE["seed"])
    features = torch.randn(PROBE["batch_size"], PROBE["input_width"], generator=generator)
    target = torch.randn(PROBE["batch_size"], PROBE["output_width"], generator=generator)
    base = torch.nn.Sequential(
        torch.nn.Linear(PROBE["input_width"], PROBE["hidden_width"]),
        torch.nn.GELU(),
        torch.nn.Linear(PROBE["hidden_width"], PROBE["output_width"]),
    )
    output = {
        "asset_class": "real",
        "platform": platform.platform(),
        "python": platform.python_version(),
        "python_executable": sys.executable,
        "logical_cpus": os.cpu_count(),
        "physically_installed_bytes": physically_installed_bytes(),
        "gpu_inventory": nvidia_inventory(),
        "pytorch": {"version": torch.__version__, "cuda_runtime": torch.version.cuda,
                    "cuda_available": torch.cuda.is_available(), "module": torch.__file__},
        "dependency_lock": dependency_lock(),
        "probe": PROBE,
        "cpu": measure(torch, "cpu", features, target, base.state_dict()),
        "gpu": {"status": "NOT_RUN", "reason": "CPU_ONLY_TORCH_BUILD" if torch.version.cuda is None
                else "TORCH_CUDA_NOT_AVAILABLE"},
        "preferred_device": "cpu",
        "gpu_over_cpu_synthetic_throughput": None,
    }
    if output["pytorch"]["cuda_available"]:
        try:
            output["gpu"] = measure(torch, "cuda", features, target, base.state_dict())
            output["preferred_device"] = "cuda"
            output["gpu_over_cpu_synthetic_throughput"] = (
                output["gpu"]["synthetic_rows_per_second"] / output["cpu"]["synthetic_rows_per_second"]
            )
        except (AssertionError, RuntimeError) as error:
            output["gpu"] = {"status": "FAIL", "reason": str(error)}
    with args.out.open("x", encoding="utf-8", newline="\n") as file:
        json.dump(output, file, indent=2, ensure_ascii=True, allow_nan=False)
        file.write("\n")
    print(json.dumps({"cpu": output["cpu"], "gpu": output["gpu"], "preferred_device": output["preferred_device"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
