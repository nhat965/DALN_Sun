"""Frozen diagnostic features. Oracle crops and full-clip RGB remain separate."""
# ruff: noqa: E402

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]

import numpy as np
import torch
from diagnose_ra05_gpu_worker import host_memory
from packages.retailaction_learned_model import load_checkpoint, state_digest
from qualify_ra06_frozen_encoder import CONFIG_SHA, WEIGHT_SHA, load_encoder, predict_features

REPORT = ROOT / "reports/generated/ra-06-retailaction"
RA05 = ROOT / "reports/generated/ra-05-retailaction"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def guard():
    memory = host_memory()
    if (
        memory["peak_working"] > 3 * 1024**3
        or memory["commit_limit"] - memory["commit"] < 512 * 1024**2
    ):
        raise RuntimeError("FEATURE_HOST_RESOURCE_GUARD")
    if torch.cuda.max_memory_reserved() > int(3.6 * 1024**3):
        raise RuntimeError("FEATURE_GPU_RESOURCE_GUARD")
    return memory


def old_features(model, raw):
    batch = len(raw)
    pixels = raw.permute(0, 1, 2, 5, 3, 4).float().div(255).sub(0.5).div(0.25)
    if model.kind == "L1":
        maps = model.encoder(pixels.reshape(-1, 3, 112, 112))
        spatial = maps.reshape(batch, 2, 8, 24, 2, 2).mean(2)
        sequence = maps.reshape(batch * 2, 8, 96).transpose(1, 2)
        features = model.temporal(sequence).flatten(1).reshape(batch, 2, 384)
        return features, spatial
    features = model.encoder(pixels.reshape(batch * 2, 8, 3, 112, 112).transpose(1, 2))
    return features.flatten(1).reshape(batch, 2, 192), None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--oracle-manifest-sha", required=True)
    args = parser.parse_args()
    report = args.report
    config = report / "ORACLE_CROP_CACHE/manifest.json"
    if sha(config) != args.oracle_manifest_sha:
        raise ValueError("ORACLE_MANIFEST_PIN")
    oracle = read(config)
    if oracle["scope"] != "ORACLE_INTERVAL_DIAGNOSTIC" or oracle["use_as_event_engine_prediction"]:
        raise ValueError("ORACLE_SCOPE_GUARD")
    target = report / "DIAGNOSTIC_FEATURES"
    target.mkdir(exist_ok=False)
    # Freeze extraction and source/checkpoint identities before any encoder forward.
    pins = {}
    for kind in ("L1", "L2"):
        directory = RA05 / "TRAINING_RESULTS" / f"{kind.lower()}-s1-s1702"
        result = read(directory / "result.json")
        if sha(directory / "model.pt") != result["checkpoint_sha256"]:
            raise ValueError("HISTORICAL_MODEL_DRIFT")
        pins[kind] = {"path": str(directory / "model.pt"), "sha256": result["checkpoint_sha256"]}
    plan = {
        "asset_class": "synthetic",
        "oracle_manifest_sha256": args.oracle_manifest_sha,
        "source_sha256": sha(Path(__file__)),
        "historical_models": pins,
        "mobilenet_weight_sha256": WEIGHT_SHA,
        "mobilenet_config_sha256": CONFIG_SHA,
        "scope": "frozen feature extraction; not event-engine prediction",
        "whole_scope": "train only S2 union DEV",
        "dtype": "FP32",
        "batch_clips": 2,
        "device": "cuda",
        "test_selected": False,
        "oracle_layout": "L1 orderedTCN features and time-mean2x2 frame maps; L2 ordered3DCNN; MobileNet perframe960 with8-frame chronology",
        "MN_pixels": "cache has exact publisher Pillow spatial224 transform of original frames; only ToTensor/Normalize applied here",
    }
    write(target / "EXTRACTION_CONFIG.json", plan)
    torch.set_num_threads(2)
    torch.manual_seed(1702)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.allow_tf32 = False
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.cuda.init()
    torch.cuda.reset_peak_memory_stats()
    start = time.perf_counter()
    models = {
        kind: load_checkpoint(Path(item["path"]), item["sha256"], "cuda")[0]
        .requires_grad_(False)
        .eval()
        for kind, item in pins.items()
    }
    mobile, _ = load_encoder("cuda")
    from PIL import Image

    _, publisher_transform = load_encoder("cpu")
    fixture_path = report / "EVIDENCE/publisher-pixel-fixture.npz"
    with np.load(fixture_path, allow_pickle=False) as fixture:
        original = fixture["original"]
        pixels = fixture["preprocessed224"]
    official = publisher_transform(Image.fromarray(original))
    spec = read(report / "weights/ra06-mobilenetv4/config.json")["pretrained_cfg"]
    actual = torch.from_numpy(pixels.copy()).permute(2, 0, 1).float().div(255)
    actual = (actual - torch.tensor(spec["mean"])[:, None, None]) / torch.tensor(spec["std"])[
        :, None, None
    ]
    if not torch.equal(official, actual):
        raise RuntimeError("PUBLISHER_PIXEL_PREPROCESS_MISMATCH")
    before = {kind: state_digest(model) for kind, model in {**models, "MN": mobile}.items()}
    arrays = {}
    for name, item in oracle["files"].items():
        path = report / "ORACLE_CROP_CACHE" / item["path"]
        if sha(path) != item["sha256"]:
            raise ValueError("ORACLE_PAYLOAD_DRIFT")
        arrays[name] = np.load(path, mmap_mode="r", allow_pickle=False)
    count = len(oracle["event_keys"])
    outputs = {
        "oracle-l1.npy": np.lib.format.open_memmap(
            target / "oracle-l1.npy", mode="w+", dtype=np.float32, shape=(count, 2, 384)
        ),
        "oracle-l2.npy": np.lib.format.open_memmap(
            target / "oracle-l2.npy", mode="w+", dtype=np.float32, shape=(count, 2, 192)
        ),
        "oracle-l1-maps.npy": np.lib.format.open_memmap(
            target / "oracle-l1-maps.npy", mode="w+", dtype=np.float32, shape=(count, 2, 24, 2, 2)
        ),
        "oracle-mobilenet.npy": np.lib.format.open_memmap(
            target / "oracle-mobilenet.npy", mode="w+", dtype=np.float32, shape=(count, 2, 8, 960)
        ),
    }
    spec = read(report / "weights/ra06-mobilenetv4/config.json")["pretrained_cfg"]
    mean = torch.tensor(spec["mean"], device="cuda").reshape(1, 3, 1, 1)
    std = torch.tensor(spec["std"], device="cuda").reshape(1, 3, 1, 1)
    replay_checked = False
    with torch.inference_mode():
        for offset in range(0, count, 2):
            guard()
            raw = torch.from_numpy(
                np.array(arrays["oracle-rgb112.npy"][offset : offset + 2], copy=True)
            ).cuda()
            l1, spatial = old_features(models["L1"], raw)
            l2, _ = old_features(models["L2"], raw)
            rgb = torch.from_numpy(
                np.array(arrays["oracle-mn224.npy"][offset : offset + 2], copy=True)
            ).cuda()
            images = rgb.permute(0, 1, 2, 5, 3, 4).reshape(-1, 3, 224, 224).float().div(255)
            features = predict_features(mobile, (images - mean) / std).reshape(len(raw), 2, 8, 960)
            if not replay_checked:
                again = predict_features(mobile, (images - mean) / std).reshape_as(features)
                if not torch.equal(again, features) or not torch.equal(
                    old_features(models["L1"], raw)[0], l1
                ):
                    raise RuntimeError("FROZEN_FEATURE_REPEAT_MISMATCH")
                replay_checked = True
            for name, tensor in (
                ("oracle-l1.npy", l1),
                ("oracle-l2.npy", l2),
                ("oracle-l1-maps.npy", spatial),
                ("oracle-mobilenet.npy", features),
            ):
                if not torch.isfinite(tensor).all():
                    raise RuntimeError("NONFINITE_FEATURE")
                outputs[name][offset : offset + len(raw)] = tensor.cpu().numpy()
            if (offset + 2) % 128 == 0:
                for name in ("oracle-rgb112.npy", "oracle-mn224.npy"):
                    arrays[name]._mmap.close()
                    arrays[name] = np.load(
                        report / "ORACLE_CROP_CACHE" / name, mmap_mode="r", allow_pickle=False
                    )
                print(
                    json.dumps(
                        {
                            "phase": "oracle",
                            "events": offset + len(raw),
                            "wall_s": time.perf_counter() - start,
                        }
                    ),
                    flush=True,
                )
    f0 = arrays["oracle-f0.npy"]
    outputs["oracle-f0.npy"] = np.lib.format.open_memmap(
        target / "oracle-f0.npy", mode="w+", dtype=np.float32, shape=f0.shape
    )
    outputs["oracle-f0.npy"][:] = f0
    prior = read(RA05 / "video-rgb8-112-v1/manifest.json")
    prior_path = RA05 / "video-rgb8-112-v1/rgb.npy"
    if sha(prior_path) != prior["file"]["sha256"]:
        raise ValueError("WHOLE_RGB_PAYLOAD_DRIFT")
    whole_positions = [index for index, key in enumerate(prior["keys"]) if key[0] == "train"]
    whole_keys = [prior["keys"][index] for index in whole_positions]
    if len(whole_keys) != 3376:
        raise ValueError("WHOLE_TRAIN_SCOPE")
    whole = np.load(prior_path, mmap_mode="r", allow_pickle=False)
    outputs["whole-l1.npy"] = np.lib.format.open_memmap(
        target / "whole-l1.npy", mode="w+", dtype=np.float32, shape=(len(whole_keys), 386)
    )
    with torch.inference_mode():
        for offset in range(0, len(whole_keys), 2):
            guard()
            positions = whole_positions[offset : offset + 2]
            raw = torch.from_numpy(np.array(whole[positions], copy=True)).cuda()
            features, _ = old_features(models["L1"], raw)
            fused = torch.cat((features.mean(1), torch.ones((len(raw), 2), device="cuda")), -1)
            outputs["whole-l1.npy"][offset : offset + len(raw)] = fused.cpu().numpy()
            if (offset + 2) % 128 == 0:
                whole._mmap.close()
                whole = np.load(prior_path, mmap_mode="r", allow_pickle=False)
                print(
                    json.dumps(
                        {
                            "phase": "whole_train",
                            "clips": offset + len(raw),
                            "wall_s": time.perf_counter() - start,
                        }
                    ),
                    flush=True,
                )
    files = {}
    for name, array in outputs.items():
        array.flush()
        files[name] = {
            "path": name,
            "sha256": sha(target / name),
            "shape": list(array.shape),
            "dtype": str(array.dtype),
            "bytes": (target / name).stat().st_size,
        }
    if any(state_digest(model) != before[kind] for kind, model in {**models, "MN": mobile}.items()):
        raise RuntimeError("FROZEN_MODEL_UPDATED")
    memory = guard()
    value = {
        "asset_class": "real",
        "scope": "COMPONENT_DIAGNOSTIC_FEATURES",
        "use_as_event_engine_prediction": False,
        "dataset_revision": oracle["dataset_revision"],
        "test_selected": False,
        "original_validation_selected": False,
        "source_sha256": sha(Path(__file__)),
        "extraction_config_sha256": sha(target / "EXTRACTION_CONFIG.json"),
        "oracle_manifest_sha256": args.oracle_manifest_sha,
        "whole_rgb_manifest_sha256": sha(RA05 / "video-rgb8-112-v1/manifest.json"),
        "event_keys": oracle["event_keys"],
        "whole_keys": whole_keys,
        "files": files,
        "frozen_state_sha256": before,
        "state_unchanged": True,
        "repeat_exact": replay_checked,
        "publisher_preprocessing_fixture_exact": True,
        "publisher_fixture_sha256": sha(fixture_path),
        "wall_s": time.perf_counter() - start,
        "peak_parent_ram_bytes": memory["peak_working"],
        "peak_vram_allocated_bytes": torch.cuda.max_memory_allocated(),
        "peak_vram_reserved_bytes": torch.cuda.max_memory_reserved(),
    }
    write(target / "manifest.json", value)
    print(
        json.dumps(
            {
                "status": "PASS",
                "manifest_sha256": sha(target / "manifest.json"),
                "wall_s": value["wall_s"],
            }
        ),
        flush=True,
    )


if __name__ == "__main__":
    main()
