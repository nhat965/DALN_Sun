"""Run apples-to-apples CPU/CUDA and optional FP16 synthetic qualification."""

import argparse
import hashlib
import io
import json
import statistics
import sys
import time
from importlib.metadata import distributions
from pathlib import Path

import torch

SEED = 1702
BATCH = 32
STEPS = 100
WIDTHS = (1154, 64, 50)


def benchmark(device, features, target, state, *, amp=False):
    model = torch.nn.Sequential(torch.nn.Linear(WIDTHS[0], WIDTHS[1]), torch.nn.GELU(),
                                torch.nn.Linear(WIDTHS[1], WIDTHS[2])).to(device)
    model.load_state_dict(state)
    features, target = features.to(device), target.to(device)
    cuda = device == "cuda"
    optimizer = torch.optim.SGD(model.parameters(), lr=1e-4)
    scaler = torch.amp.GradScaler(device="cuda", enabled=amp)
    initial = [parameter.detach().clone() for parameter in model.parameters()]

    def step():
        optimizer.zero_grad(set_to_none=True)
        with torch.autocast(device_type=device, dtype=torch.float16, enabled=amp):
            output = model(features)
            loss = torch.nn.functional.mse_loss(output, target)
        scaler.scale(loss).backward()
        scaler.step(optimizer)
        scaler.update()
        return loss, output.dtype

    for _ in range(10):
        step()
    if cuda:
        torch.cuda.synchronize()
        torch.cuda.reset_peak_memory_stats()
    timings = []
    for _ in range(5):
        start = time.perf_counter()
        for _ in range(STEPS):
            loss, output_dtype = step()
        if cuda:
            torch.cuda.synchronize()
        timings.append(time.perf_counter() - start)
    if not torch.isfinite(loss).item() or not all(torch.isfinite(p.grad).all().item() for p in model.parameters()):
        raise RuntimeError("Nonfinite loss or gradients")
    if not any((first != last).any().item() for first, last in zip(initial, model.parameters(), strict=True)):
        raise RuntimeError("Optimizer did not change parameters")
    return {
        "status": "PASS", "output_dtype": str(output_dtype),
        "loss": loss.item(), "wall_seconds_per_100_steps": timings,
        "median_rows_per_second": STEPS * BATCH / statistics.median(timings),
        "peak_torch_allocated_bytes": torch.cuda.max_memory_allocated() if cuda else None,
        "peak_torch_reserved_bytes": torch.cuda.max_memory_reserved() if cuda else None,
    }


def video_probe():
    import torchvision

    encoder = torchvision.models.video.r3d_18(weights=None).cuda().eval()
    clip = torch.randn(1, 3, 8, 64, 64, device="cuda")
    torch.cuda.reset_peak_memory_stats()
    start = time.perf_counter()
    with torch.inference_mode(), torch.autocast(device_type="cuda", dtype=torch.float16):
        features = encoder.stem(clip)
        for layer in (encoder.layer1, encoder.layer2, encoder.layer3, encoder.layer4, encoder.avgpool):
            features = layer(features)
    torch.cuda.synchronize()
    elapsed = time.perf_counter() - start
    peak = torch.cuda.max_memory_allocated()
    if not torch.isfinite(features).all().item():
        raise RuntimeError("Nonfinite video features")
    payload = io.BytesIO()
    torch.save(encoder.state_dict(), payload)
    payload.seek(0)
    restored = torchvision.models.video.r3d_18(weights=None)
    restored.load_state_dict(torch.load(payload, map_location="cpu", weights_only=True), strict=True)
    exact = all(torch.equal(original.cpu(), restored.state_dict()[name])
                for name, original in encoder.state_dict().items())
    if not exact:
        raise RuntimeError("Synthetic video state round trip mismatch")
    return {
        "status": "PASS", "architecture": "torchvision r3d_18", "torchvision": torchvision.__version__,
        "weights": "random_initialization_no_external_checkpoint", "input_shape": list(clip.shape),
        "feature_shape": list(features.shape), "dtype": str(features.dtype), "forward_wall_seconds": elapsed,
        "peak_torch_allocated_bytes": peak, "save_load_weights_only_exact": exact,
    }


def dependency_lock():
    locked = {}
    for dist in distributions():
        record = dist.read_text("RECORD")
        locked[dist.metadata["Name"]] = {
            "version": dist.version,
            "record_sha256": hashlib.sha256(record.encode()).hexdigest() if record is not None else None,
        }
    return locked


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    opts = parser.parse_args()
    if opts.out.exists():
        raise FileExistsError(opts.out)
    torch.set_num_threads(2)
    torch.manual_seed(SEED)
    features = torch.randn(BATCH, WIDTHS[0])
    target = torch.randn(BATCH, WIDTHS[2])
    host = torch.nn.Sequential(torch.nn.Linear(WIDTHS[0], WIDTHS[1]), torch.nn.GELU(),
                               torch.nn.Linear(WIDTHS[1], WIDTHS[2]))
    state = host.state_dict()
    result = {"asset_class": "real", "fixture_class": "synthetic", "python": sys.version,
              "torch": torch.__version__, "torch_module": torch.__file__, "cuda_runtime": torch.version.cuda,
              "cuda_available": torch.cuda.is_available(), "batch": BATCH, "seed": SEED,
              "parameter_count": sum(p.numel() for p in host.parameters()),
              "dependencies": dependency_lock(),
              "cpu_fp32": benchmark("cpu", features, target, state)}
    if result["cuda_available"]:
        props = torch.cuda.get_device_properties(0)
        result["gpu"] = {"name": props.name, "compute_capability": [props.major, props.minor],
                         "total_memory_bytes": props.total_memory, "cudnn_version": torch.backends.cudnn.version(),
                         "compiled_architectures": torch.cuda.get_arch_list()}
        checks = torch.arange(4, device="cuda").square().sum()
        if checks.item() != 14:
            raise RuntimeError("CUDA device tensor first check failed")
        result["cuda_tensor_check"] = "PASS"
        for key, amp in (("cuda_fp32", False), ("cuda_fp16_amp", True)):
            try:
                result[key] = benchmark("cuda", features, target, state, amp=amp)
            except RuntimeError as error:
                result[key] = {"status": "FAIL", "reason": str(error)}
        try:
            result["video_encoder"] = video_probe()
        except (ImportError, RuntimeError) as error:
            result["video_encoder"] = {"status": "FAIL", "reason": str(error)}
    else:
        result.update(cuda_tensor_check="NOT_RUN", cuda_fp32={"status": "NOT_RUN"},
                      cuda_fp16_amp={"status": "NOT_RUN"})
    opts.out.parent.mkdir(parents=True, exist_ok=True)
    with opts.out.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, indent=2)
    print(json.dumps(result))
    return 0 if result["cuda_fp32"]["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
