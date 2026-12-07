"""Offline frozen MobileNetV4 feature adapter and bounded fitting-only runtime check."""

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEIGHTS = ROOT / "reports/generated/ra-06-retailaction/weights/ra06-mobilenetv4"
DEPS = Path("D:/SmartStore_Envs/ra06-encoder-deps")
WEIGHT_SHA = "7a7102ec18f62bbfb555b6fe829bbb5af749516b84174926c29ffdfdfc03aec4"
CONFIG_SHA = "ecd20bcf1287aaa88129a736d188904d0b134c96e152b55b241be895657fe41a"


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def load_encoder(device):
    """Return a frozen encoder and exact publisher 224 preprocessing for RGB PIL images."""
    if str(DEPS) not in sys.path:
        sys.path.insert(0, str(DEPS))
    os.environ["HF_HUB_OFFLINE"] = "1"
    import timm
    from safetensors.torch import load_file

    if not Path(timm.__file__).resolve().is_relative_to(DEPS.resolve()) or timm.__version__ != "1.0.15":
        raise RuntimeError("TIMM_DEPENDENCY_DRIFT")
    config_file = WEIGHTS / "config.json"
    weights_file = WEIGHTS / "model.safetensors"
    if sha(config_file) != CONFIG_SHA or sha(weights_file) != WEIGHT_SHA:
        raise RuntimeError("MOBILENET_ARTIFACT_PIN_MISMATCH")
    config = json.loads(config_file.read_bytes())
    model = timm.create_model(config["architecture"], pretrained=False, num_classes=config["num_classes"])
    model.load_state_dict(load_file(weights_file, device="cpu"), strict=True)
    model.requires_grad_(False).eval().to(device)
    spec = config["pretrained_cfg"]
    preprocess = timm.data.create_transform(
        input_size=tuple(spec["input_size"]), interpolation=spec["interpolation"],
        mean=tuple(spec["mean"]), std=tuple(spec["std"]), crop_pct=spec["crop_pct"],
        crop_mode=spec["crop_mode"], is_training=False,
    )
    return model, preprocess


def predict_features(model, frames):
    """Return pooled features [B,960] for preprocessed FP32 RGB [B,3,224,224]."""
    import torch

    if list(frames.shape[1:]) != [3, 224, 224] or frames.ndim != 4 or frames.dtype != torch.float32:
        raise ValueError("Expected FP32 batch of normalized RGB frames [B,3,224,224]")
    if model.training or any(p.requires_grad for p in model.parameters()):
        raise ValueError("Frozen evaluation-mode encoder required")
    with torch.inference_mode():
        maps = model.forward_features(frames)
        return maps.mean(dim=(-2, -1))


def main():
    from diagnose_ra05_gpu_worker import host_memory
    from qualify_ra06_gpu_worker import REGISTRY

    def mark(stage, torch=None, **fields):
        host = host_memory()
        cuda = {}
        if torch is not None and torch.cuda.is_initialized():
            torch.cuda.synchronize()
            free, total = torch.cuda.mem_get_info()
            cuda = {"allocated_peak": torch.cuda.max_memory_allocated(),
                    "reserved_peak": torch.cuda.max_memory_reserved(), "free": free, "total": total}
        print(json.dumps({"stage": stage, "pid": os.getpid(), "host": host, "cuda": cuda, **fields}), flush=True)
        if host["peak_working"] > 3 * 1024**3 or host["commit_limit"]-host["commit"] < 512 * 1024**2:
            raise RuntimeError("HOST_RESOURCE_GUARD")
        if cuda and cuda["reserved_peak"] > 3865470566:
            raise RuntimeError("GPU_RESOURCE_GUARD")

    mark("before_import", python=sys.executable, source_sha256=sha(Path(__file__)))
    import train_ra05_learned as run
    from PIL import Image

    np, torch = run.np, run.torch
    run.configure(1702)
    torch.cuda.init()
    mark("cuda_ready", torch, torch_version=torch.__version__, device=torch.cuda.get_device_name())
    model, preprocess = load_encoder("cuda")
    state_before = run.state_digest(model)
    mark("model_loaded", torch, weight_sha256=WEIGHT_SHA, config_sha256=CONFIG_SHA,
         state_sha256=state_before, parameter_count=sum(p.numel() for p in model.parameters()),
         trainable_count=sum(p.numel() for p in model.parameters() if p.requires_grad),
         transform=str(preprocess))
    registry = run.verified(run.REPORT, REGISTRY)
    array, lookup = run.context(run.REPORT, registry)
    ids = run.read(run.REPORT / "TRAINING_DATA_MANIFESTS/SANITY8.json")["sample_ids"][:2]
    fitting = run.read(run.REPORT / "TRAINING_DATA_MANIFESTS/S1.json")["sample_ids"]
    if not set(ids) <= set(fitting):
        raise ValueError("NOT_FITTING")

    def replay(frame):
        tensor = preprocess(Image.fromarray(frame)).unsqueeze(0).to("cuda")
        first = predict_features(model, tensor)
        second = predict_features(model, tensor)
        if first.shape != (1, 960) or not torch.isfinite(first).all() or not torch.equal(first, second):
            raise RuntimeError(f"FEATURE_DIMENSION_FINITE_OR_REPLAY: shape={tuple(first.shape)} finite={bool(torch.isfinite(first).all())} exact={torch.equal(first,second)}")
        return first.cpu().numpy().tobytes()

    grid = np.arange(224 * 224 * 3, dtype=np.uint32).reshape(224, 224, 3).astype(np.uint8)
    fixture = replay(grid)
    mark("synthetic_224_replayed", torch, asset_class="synthetic",
         feature_sha256=hashlib.sha256(fixture).hexdigest())
    output_digests = []
    for sid in ids:
        clip = array[lookup[("train", sid)]]
        features = hashlib.sha256()
        for view in clip:
            for frame in view:
                features.update(replay(frame))
        output_digests.append(features.hexdigest())
        mark("real_clip_replayed", torch, asset_class="real", sample_id=sid, source_shape=list(clip.shape),
             input_sha256=hashlib.sha256(memoryview(clip)).hexdigest(), feature_shape=[2, 8, 960],
             feature_sha256=features.hexdigest())
    if len(set(output_digests)) != len(ids) or run.state_digest(model) != state_before:
        raise RuntimeError("DEGENERATE_FEATURES_OR_STATE_DRIFT")
    mark("PASS", torch, feature_dim=960, rgb_only=True, replay_exact=True, model_state_unchanged=True,
         actual_clips=len(ids), actual_frames=len(ids)*16, freeze=True,
         real_scope="RA05 112px cached fitting RGB transformed to 224; no native-decoded 224px accuracy claim")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    main()
