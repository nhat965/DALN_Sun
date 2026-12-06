"""Bounded fresh-process CUDA probes, with fitting-only evidence for real steps."""

import argparse
import ctypes
import hashlib
import io
import json
import os
import sys
import time
from ctypes import wintypes
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
RA04 = ROOT / "reports/generated/ra-04-retailaction"
IDS = ("000049", "000089", "000028", "000078", "000012", "000017", "000501", "000557")
PINS = {
    "features-v1/manifest.json": "0fcc95fa06443e48b86136a84e53996fca1165c2c8640bca1103f7a7642f38a8",
    "TRAINING_MANIFESTS/S1.json": "31eee07cab5e85510c80aae38a72df08804cf2c44f58c948979a68755975cfce",
    "EXPERIMENT_REGISTRY_ISOLATED_FAILED.json": "50fef5cc7b221959d96a97f1dde30a9d24ee9717680040af69d6faa12642a14f",
}


def host_memory():
    class GlobalMemory(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("load", wintypes.DWORD)] + [
            (name, ctypes.c_ulonglong) for name in (
                "physical_total", "physical_available", "commit_limit", "commit_available",
                "virtual_total", "virtual_available", "extended_virtual_available",
            )
        ]

    class Performance(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD)] + [(name, ctypes.c_size_t) for name in (
            "commit", "commit_limit", "commit_peak", "physical_total", "physical_available",
            "cache", "kernel", "kernel_paged", "kernel_nonpaged", "page_size",
        )] + [(name, wintypes.DWORD) for name in ("handles", "processes", "threads")]

    class Process(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
            (name, ctypes.c_size_t) for name in (
                "peak_working", "working", "quota_peak_paged", "quota_paged", "quota_peak_nonpaged",
                "quota_nonpaged", "pagefile", "peak_pagefile", "private",
            )
        ]

    perf, proc, global_memory = Performance(), Process(), GlobalMemory()
    perf.cb, proc.cb, global_memory.size = ctypes.sizeof(perf), ctypes.sizeof(proc), ctypes.sizeof(global_memory)
    api = ctypes.WinDLL("psapi", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    current = kernel.GetCurrentProcess
    current.argtypes, current.restype = [], wintypes.HANDLE
    api.GetPerformanceInfo.argtypes = [ctypes.POINTER(Performance), wintypes.DWORD]
    api.GetPerformanceInfo.restype = wintypes.BOOL
    api.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Process), wintypes.DWORD]
    api.GetProcessMemoryInfo.restype = wintypes.BOOL
    kernel.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(GlobalMemory)]
    kernel.GlobalMemoryStatusEx.restype = wintypes.BOOL
    if not kernel.GlobalMemoryStatusEx(ctypes.byref(global_memory)):
        raise ctypes.WinError(ctypes.get_last_error())
    if not api.GetPerformanceInfo(ctypes.byref(perf), perf.cb):
        raise ctypes.WinError(ctypes.get_last_error())
    if not api.GetProcessMemoryInfo(current(), ctypes.byref(proc), proc.cb):
        raise ctypes.WinError(ctypes.get_last_error())
    return {"commit": perf.commit * perf.page_size, "commit_limit": perf.commit_limit * perf.page_size,
            "physical_available": perf.physical_available * perf.page_size,
            "process_working": proc.working, "peak_working": proc.peak_working,
            "private_commit": proc.private,
            "global_memory_load_percent": global_memory.load,
            "global_memory_commit_available": global_memory.commit_available}


def emit(stage, **data):
    print(json.dumps({"stage": stage, "host_bytes": host_memory(), **data}), flush=True)


def mark(torch, stage, **data):
    torch.cuda.synchronize()
    free, total = torch.cuda.mem_get_info()
    emit(stage, cuda_bytes={
        "free": free, "total": total, "allocated": torch.cuda.memory_allocated(),
        "reserved": torch.cuda.memory_reserved(), "peak_allocated": torch.cuda.max_memory_allocated(),
        "peak_reserved": torch.cuda.max_memory_reserved(),
    }, **data)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fitting_data():
    import numpy as np

    for name in ("features-v1/manifest.json", "TRAINING_MANIFESTS/S1.json"):
        if digest(RA04 / name) != PINS[name]:
            raise ValueError(f"Historical input pin mismatch: {name}")
    spec = json.loads((RA04 / "features-v1/manifest.json").read_bytes())
    fitting = json.loads((RA04 / "TRAINING_MANIFESTS/S1.json").read_bytes())["sample_ids"]
    if spec["dataset_revision"] != "49cb590723db921a4bd5a38adea92f6abd3f7a00" or spec["test_selected"] is not False:
        raise ValueError("Invalid historical feature scope")
    if not set(IDS).issubset(fitting):
        raise ValueError("Smoke IDs do not belong to fitting")
    mapping = {tuple(key): idx for idx, key in enumerate(spec["keys"]) if key[0] == "train"}
    cache = RA04 / "features-v1/rgb16.npy"
    if digest(cache) != spec["files"]["rgb16.npy"]["sha256"]:
        raise ValueError("Historical RGB cache bytes changed")
    values = np.load(cache, mmap_mode="r", allow_pickle=False)
    if values.dtype != np.uint8 or tuple(values.shape[1:]) != (2, 16, 64, 64, 3):
        raise ValueError("Unexpected RGB representation")
    labels = {}
    index = ROOT / "reports/generated/ra-01-retailaction/EVIDENCE/sample_index.jsonl"
    if digest(index) != "a9114ae7bf31381cb522131ecc199d2bd51886b358bb28a9b7c7ace2e4b36349":
        raise ValueError("Historical annotation index pin mismatch")
    with index.open("rb") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] == "train" and row["sample_id"] in IDS:
                labels[row["sample_id"]] = row["labels"]
    emit("fitting_inputs_verified", split="train", sample_ids=IDS, asset_class="real",
         cache_sha256=spec["files"]["rgb16.npy"]["sha256"])
    return values, [mapping[("train", sid)] for sid in IDS], [labels[sid] for sid in IDS]


def proposed_model(torch):
    from torch import nn

    class Profile112(nn.Module):
        def __init__(self):
            super().__init__()
            self.frame = nn.Sequential(
                nn.Conv2d(3, 8, 3, 2, 1), nn.ReLU(),
                nn.Conv2d(8, 16, 3, 2, 1), nn.ReLU(),
                nn.Conv2d(16, 24, 3, 2, 1), nn.ReLU(), nn.AvgPool2d(7, 7),
            )
            self.temporal = nn.Sequential(nn.Conv1d(96, 48, 3, padding=1), nn.ReLU(),
                                          nn.Conv1d(48, 48, 3, padding=2, dilation=2), nn.ReLU())
            self.head = nn.Linear(48 * 8, 51)

        def forward(self, rgb):
            count = rgb.shape[0]
            x = rgb.permute(0, 1, 2, 5, 3, 4).reshape(-1, 3, 112, 112).float() / 255
            features = self.frame(x).reshape(count, 2, 8, 96).mean(1)
            values = self.head(self.temporal(features.transpose(1, 2)).flatten(1))
            events = values[:, :50].reshape(count, 5, 10)
            return {"logits": events[..., :4], "intervals": events[..., 4:6].sigmoid().sort(-1).values,
                    "points": events[..., 6:].sigmoid(), "presence_logits": values[:, 50]}

    return Profile112()


def load_dlls():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
    kernel.GetModuleHandleW.restype = wintypes.HMODULE
    kernel.GetModuleFileNameW.argtypes = [wintypes.HMODULE, wintypes.LPWSTR, wintypes.DWORD]
    kernel.GetModuleFileNameW.restype = wintypes.DWORD
    result = {}
    for name in ("nvcuda.dll", "cudart64_110.dll", "cublas64_11.dll", "cublasLt64_11.dll",
                 "cudnn64_9.dll", "torch_cuda.dll"):
        handle = kernel.GetModuleHandleW(name)
        if handle:
            buffer = ctypes.create_unicode_buffer(32768)
            if kernel.GetModuleFileNameW(handle, buffer, len(buffer)):
                result[name] = buffer.value
    return result


def archived_ra04(target, torch):
    import runpy
    import shutil

    registry_name = "EXPERIMENT_REGISTRY_ISOLATED_FAILED.json"
    registry_file = RA04 / registry_name
    if digest(registry_file) != PINS[registry_name]:
        raise ValueError("RA04 archive registry pin mismatch")
    registry = json.loads(registry_file.read_bytes())
    runner = RA04 / "EVIDENCE/isolated-failed-profile/run_ra04_reliability.py"
    if digest(runner) != registry["source_hashes"]["scripts/run_ra04_reliability.py"]:
        raise ValueError("RA04 archived runner pin mismatch")
    model_source = ROOT / "packages/retailaction_reliable_model/__init__.py"
    if digest(model_source) != registry["source_hashes"]["packages/retailaction_reliable_model/__init__.py"]:
        raise ValueError("Installed model differs from archived runner pin")
    implementation = runpy.run_path(str(runner), run_name="ra04_archived_worker")
    for source, relative in [
        (registry_file, "EXPERIMENT_REGISTRY.json"),
        (RA04 / "features-v1/manifest.json", "features-v1/manifest.json"),
        (RA04 / "TRAINING_MANIFESTS/S1.json", "TRAINING_MANIFESTS/S1.json"),
    ]:
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
    emit("archived_runner_context_before", asset_class="real", split="train", archived_registry_sha256=digest(registry_file),
         runner_sha256=digest(runner), mode="original train_one, canonical inputs, fresh output")
    context = implementation["context"](RA04, registry)
    emit("archived_runner_train_one_before", shape=[2, 2, 16, 64, 64, 3], dtype="uint8", amp=True)
    result = implementation["train_one"](target, registry, context, "E4", 1702, True)
    mark(torch, "PASS", result=result, dlls=load_dlls())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step", choices=[
        *list("ABCDEFGHIJK"), "K_batch2", "K_amp", "P112", "P112_lead", "RA04_exact", "RA04_archived",
    ])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--learned-module", type=Path)
    args = parser.parse_args()
    emit("start", pid=os.getpid(), python=sys.executable, python_version=sys.version,
         profile=args.step, workers=0, amp=False, cuda_env={key: os.getenv(key) for key in (
             "CUBLAS_WORKSPACE_CONFIG", "PYTORCH_CUDA_ALLOC_CONF", "CUDA_MODULE_LOADING", "CUDA_VISIBLE_DEVICES",
         )})
    import torch
    from torch import nn

    torch.set_num_threads(2)
    torch.manual_seed(1702)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    emit("torch_imported", torch=torch.__version__, runtime=torch.version.cuda, module=torch.__file__)
    if args.step == "RA04_archived":
        archived_ra04(args.out, torch)
        return
    model_step = args.step in ("F", "G", "H", "I", "J", "K", "K_batch2", "K_amp", "RA04_exact", "P112", "P112_lead")
    real = args.step in ("H", "K", "K_batch2", "K_amp", "RA04_exact")
    amp = args.step in ("K_amp", "RA04_exact")
    batch = 2 if args.step in ("K_batch2", "K_amp", "RA04_exact") else 1
    if real:
        values, positions, labels = fitting_data()
    torch.cuda.init()
    mark(torch, "cuda_initialized", device=torch.cuda.get_device_name(), dlls=load_dlls())
    torch.cuda.reset_peak_memory_stats()
    substep = args.step
    if substep in "ABCDE" and not model_step:
        shapes = {"A": (1, 16), "B": (1, 512, 512), "C": (1, 3, 64, 64),
                  "D": (1, 3, 8, 64, 64), "E": (1, 192, 16)}
        shape = shapes[substep]
        mark(torch, "input_before", shape=shape, dtype="float32", batch=1)
        x = torch.rand(shape, device="cuda", requires_grad=True)
        if substep == "A":
            y = x.square()
        elif substep == "B":
            y = x @ x.transpose(-1, -2)
        else:
            layer = {"C": nn.Conv2d(3, 16, 3), "D": nn.Conv3d(3, 8, 3),
                     "E": nn.Sequential(nn.Conv1d(192, 32, 3, padding=1),
                                        nn.Conv1d(32, 32, 3, padding=2, dilation=2))}[substep].cuda()
            y = layer(x)
            y.square().mean().backward()
            if not torch.isfinite(x.grad).all():
                raise RuntimeError("Nonfinite convolution gradient")
        if not torch.isfinite(y).all():
            raise RuntimeError("Nonfinite output")
        mark(torch, "PASS", dlls=load_dlls())
        return
    from packages.retailaction_model import class_weights
    from packages.retailaction_reliable_model import VideoHead
    from packages.retailaction_research_model import clip_alpha, research_loss

    original = args.step == "RA04_exact"
    if original:
        import numpy as np

        registry_path = RA04 / "EXPERIMENT_REGISTRY_ISOLATED_FAILED.json"
        if digest(registry_path) != PINS[registry_path.name]:
            raise ValueError("RA04 failed configuration pin mismatch")
        settings = json.loads(registry_path.read_bytes())["training"]
        accumulation, learning_rate = settings["video_accumulation"], settings["video_lr"]
        rng = np.random.default_rng(1702)
        orders = [rng.permutation(len(IDS)) for _ in range(2)]
        groups = [order[start : start + batch] for order in orders for start in range(0, len(IDS), batch)]
    else:
        accumulation, learning_rate = 1, 0.001
        steps = 8 if args.step == "J" else 4 if args.step in ("K", "K_batch2", "K_amp", "P112", "P112_lead") else 1
        groups = [[(idx + offset) % len(IDS) for offset in range(batch)] for idx in range(steps)]

    def input_batch(indices):
        if real:
            import numpy as np

            raw = np.stack([values[positions[index]] for index in indices])
            return torch.from_numpy(raw).to("cuda")
        shape = (batch, 2, 8, 112, 112, 3) if args.step.startswith("P112") else (batch, 2, 16, 64, 64, 3)
        return torch.randint(256, shape, device="cuda", dtype=torch.uint8)

    if args.step == "P112_lead":
        import runpy

        if args.learned_module is None:
            parser.error("P112_lead requires --learned-module")
        emit("learned_source_verified", sha256=digest(args.learned_module), file=str(args.learned_module))
        net = runpy.run_path(str(args.learned_module))["VideoEventModel"]("L1").cuda()
    else:
        net = (proposed_model(torch) if args.step == "P112" else VideoHead()).cuda()
    optimizer = torch.optim.Adam(net.parameters(), lr=learning_rate)
    scaler = torch.amp.GradScaler("cuda", enabled=amp)
    if real:
        weights, _ = class_weights(labels)
        alpha = clip_alpha(labels)
        truth = [bool(items) for items in labels]
        positive_weight = truth.count(False) / truth.count(True)
    before = [p.detach().clone() for p in net.parameters()]
    epoch_start = time.perf_counter()
    timings = []
    losses = []
    for idx, selected in enumerate(groups):
        start = time.perf_counter()
        x = input_batch(selected)
        mark(torch, "forward_before", step=idx, shape=list(x.shape), dtype=str(x.dtype),
             batch=batch, amp=amp, asset_class="real" if real else "synthetic")
        with torch.autocast("cuda", enabled=amp, dtype=torch.float16):
            outputs = net(x)
        mark(torch, "forward_after", step=idx, output_dtype=str(outputs["logits"].dtype))
        output = {key: value.float() for key, value in outputs.items()}
        if real:
            loss = research_loss(output, [labels[index] for index in selected], "masked_mean_pair", weights, "B", alpha)
            loss += nn.functional.binary_cross_entropy_with_logits(
                output["presence_logits"], torch.tensor([truth[index] for index in selected], dtype=torch.float32, device="cuda"),
                pos_weight=torch.tensor(positive_weight, device="cuda"),
            )
        else:
            loss = sum(value.square().mean() for value in output.values())
        steps_in_epoch = len(IDS) // batch if original else len(groups)
        step_in_epoch = idx % steps_in_epoch
        group_start = step_in_epoch // accumulation * accumulation
        group_size = min(accumulation, steps_in_epoch - group_start)
        scaler.scale(loss / group_size).backward()
        mark(torch, "backward_after", step=idx, loss=loss.item())
        if (step_in_epoch + 1) % accumulation == 0 or step_in_epoch + 1 == steps_in_epoch:
            scaler.unscale_(optimizer)
            if not all(p.grad is not None and torch.isfinite(p.grad).all() for p in net.parameters()):
                raise RuntimeError("Nonfinite/missing parameter gradient")
            if args.step not in ("F", "H"):
                scaler.step(optimizer)
                scaler.update()
            optimizer.zero_grad(set_to_none=True)
        torch.cuda.synchronize()
        timings.append(time.perf_counter() - start)
        losses.append(loss.item())
    if args.step not in ("F", "H") and not any((a != b).any() for a, b in zip(before, net.parameters(), strict=True)):
        raise RuntimeError("Optimizer did not update weights")
    if args.step in ("I", "K", "K_batch2", "K_amp", "RA04_exact"):
        payload = io.BytesIO()
        torch.save(net.state_dict(), payload)
        payload.seek(0)
        restored = VideoHead().cuda().eval()
        restored.load_state_dict(torch.load(payload, map_location="cuda", weights_only=True), strict=True)
        with torch.inference_mode():
            expected, observed = net.eval()(x), restored(x)
        if not all(torch.equal(value, observed[key]) for key, value in expected.items()):
            raise RuntimeError("Checkpoint inference unequal")
        checkpoint = args.out / "model.pt"
        with checkpoint.open("xb") as stream:
            stream.write(payload.getbuffer())
        mark(torch, "checkpoint_exact", sha256=digest(checkpoint))
    mark(torch, "PASS", losses=losses, step_seconds=timings, total_wall_s=time.perf_counter() - epoch_start,
         dlls=load_dlls(), parameters=sum(p.numel() for p in net.parameters()))


if __name__ == "__main__":
    main()
