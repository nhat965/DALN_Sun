"""One-shot synthetic VideoHead device/backend qualification; no dataset reads."""
import argparse
import json
import os
import sys
from pathlib import Path

os.environ["CUBLAS_WORKSPACE_CONFIG"] = ":4096:8"
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), "D:/Đồ án liên ngành"]

import torch

from packages.retailaction_reliable_model import VideoHead


def mark(stage, **fields):
    torch.cuda.synchronize()
    print(json.dumps({"stage": stage, **fields}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=("frozen_amp", "amp_no_cudnn", "fp32"))
    args = parser.parse_args()
    torch.set_num_threads(2)
    torch.manual_seed(1702)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.enabled = args.profile != "amp_no_cudnn"
    amp = args.profile != "fp32"
    print(json.dumps({"asset_class": "synthetic", "profile": args.profile, "torch": torch.__version__,
                      "enabled_cudnn": torch.backends.cudnn.enabled, "amp": amp, "deterministic": True,
                      "shape": [2, 2, 16, 64, 64, 3]}), flush=True)
    gpu = torch.cuda.get_device_properties(0)
    mark("cuda_initialized", name=gpu.name, free_total_bytes=list(torch.cuda.mem_get_info()))
    model = VideoHead().cuda()
    x = torch.randint(0, 256, (2, 2, 16, 64, 64, 3), dtype=torch.uint8).cuda()
    optimizer = torch.optim.Adam(model.parameters(), lr=0.001)
    scaler = torch.amp.GradScaler("cuda", enabled=amp)
    torch.cuda.reset_peak_memory_stats()
    mark("fixture_and_optimizer_ready")
    for name, module in (
        ("conv2d_1", model.frame_encoder[0]), ("conv2d_2", model.frame_encoder[2]),
        ("conv2d_3", model.frame_encoder[4]), ("conv1d_1", model.temporal[0]),
        ("conv1d_2", model.temporal[2]),
    ):
        def before(_module, _args, label=name):
            mark(label + "_start")
        def after(_module, _args, _output, label=name):
            mark(label + "_complete")
        module.register_forward_pre_hook(before)
        module.register_forward_hook(after)
    with torch.autocast("cuda", dtype=torch.float16, enabled=amp):
        output = model(x)
    mark("forward_complete", dtype=str(output["logits"].dtype))
    output = {key: value.float() for key, value in output.items()}
    loss = sum(value.square().mean() for value in output.values())
    mark("loss_complete", loss=loss.item())
    scaler.scale(loss).backward()
    mark("backward_complete")
    scaler.unscale_(optimizer)
    assert all(parameter.grad is not None and torch.isfinite(parameter.grad).all().item()
               for parameter in model.parameters())
    scaler.step(optimizer)
    scaler.update()
    mark("PASS", peak_allocated=torch.cuda.max_memory_allocated(), peak_reserved=torch.cuda.max_memory_reserved())


if __name__ == "__main__":
    main()
