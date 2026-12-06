"""Read-only environment qualification; no installs/driver changes/weights download."""

import importlib.util
import json
import subprocess
import sys
import time
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]


def run(argv):
    result = subprocess.run(
        argv, capture_output=True, text=True, encoding="utf-8", errors="replace", check=False
    )
    return {
        "argv": argv,
        "exit_code": result.returncode,
        "stdout": result.stdout,
        "stderr": result.stderr,
    }


def main():
    report = ROOT / "reports/generated/ra-02-retailaction"
    (report / "EVIDENCE").mkdir(parents=True, exist_ok=True)
    # Only tiny standard Torch operations. This is compute qualification, not model evaluation.
    torch.set_num_threads(2)
    start = time.perf_counter()
    x = torch.linspace(0, 1, 256 * 64).reshape(256, 64)
    layer = torch.nn.Linear(64, 16)
    loss = layer(x).square().mean()
    loss.backward()
    commands = [
        run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free,driver_version",
                "--format=csv",
            ]
        ),
        run(
            [
                "node",
                "-e",
                'const os=require("os"),fs=require("fs");console.log(JSON.stringify({cpu:os.cpus()[0].model,logical:os.cpus().length,ram:os.totalmem(),free:os.freemem(),disks:["C:/","D:/"].map(path=>({path,...fs.statfsSync(path)}))}))',
            ]
        ),
    ]
    data = {
        "asset_class": "real",
        "kind": "LOCAL_COMPUTE_QUALIFICATION",
        "python": sys.version,
        "executable": sys.executable,
        "torch": torch.__version__,
        "torch_cuda_build": torch.version.cuda,
        "cuda_available": torch.cuda.is_available(),
        "cpu_smoke": {
            "finite_loss": bool(torch.isfinite(loss)),
            "backward_finite": all(bool(torch.isfinite(p.grad).all()) for p in layer.parameters()),
            "wall_s": time.perf_counter() - start,
        },
        "dependencies": {
            key: bool(importlib.util.find_spec(key))
            for key in ("numpy", "cv2", "torchvision", "pytorchvideo", "venv", "ensurepip")
        },
        "commands": commands,
        "recommended_profile": "CPU, 2 Torch threads, fixed-feature head training; no system changes",
        "gpu_runtime_status": "BLOCKED_CUDA_ENABLED_TORCH_NOT_INSTALLED",
        "peak_model_vram_bytes": None,
        "compatibility_sources": [
            "https://pytorch.org/get-started/previous-versions/",
            "https://github.com/pytorch/pytorch/blob/main/RELEASE.md",
            "https://docs.nvidia.com/deploy/cuda-compatibility/latest/minor-version-compatibility.html",
        ],
        "notes": [
            "Driver537.70/RTX3050 hardware observed; not a CUDA runtime test",
            "A CUDA11.8 wheel is a potential isolated-environment option per official compatibility sources, not installed/qualified",
            "No driver, global Python or historical portable environment modified",
        ],
    }
    (report / "EVIDENCE/environment_qualification.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        json.dumps(
            {"cpu_smoke": data["cpu_smoke"], "cuda": data["cuda_available"], "torch": data["torch"]}
        )
    )


if __name__ == "__main__":
    main()
