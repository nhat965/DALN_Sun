"""Frozen RA-04 hypotheses. RGB-only inference, train-dev-only thresholds, test sealed."""

import argparse
import ctypes
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
HERE = Path(__file__).resolve().parents[1]
ROOT = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(HERE), str(ROOT)]

import numpy as np
import torch
from torch import nn

from packages.retailaction_evaluation import evaluate_events
from packages.retailaction_events import annotation_events, load_bundle, publish_bundle
from packages.retailaction_model import class_weights, prediction_records
from packages.retailaction_reliable_model import load, make, pooled, save
from packages.retailaction_research_model import clip_alpha, research_loss
from packages.retailaction_research_model import load as load_ra03

REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
RA1 = ROOT / "reports/generated/ra-01-retailaction"
RA2 = ROOT / "reports/generated/ra-02-retailaction"
RA3 = ROOT / "reports/generated/ra-03-retailaction"
REPORT = HERE / "reports/generated/ra-04-retailaction"


def sha(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def memory():
    class Info(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("faults", ctypes.c_ulong)] + [
            (name, ctypes.c_size_t) for name in ["peak", "working", "a", "b", "c", "d", "e", "f"]
        ]

    info = Info()
    info.cb = ctypes.sizeof(info)
    handle = ctypes.windll.kernel32.GetCurrentProcess
    handle.restype = ctypes.c_void_p
    api = ctypes.windll.psapi.GetProcessMemoryInfo
    api.argtypes = [ctypes.c_void_p, ctypes.POINTER(Info), ctypes.c_ulong]
    if not api(handle(), ctypes.byref(info), info.cb):
        raise RuntimeError("MEMORY_MEASUREMENT_FAILED")
    return int(info.peak)


def freeze(report):
    config = {
        "asset_class": "synthetic",
        "protocol": "ra04-background-reliability-1.0",
        "profile_amendment": read(report / "PROFILE_AMENDMENT.json")
        if (report / "PROFILE_AMENDMENT.json").exists()
        else None,
        "dataset_revision": REVISION,
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "seeds": [1702, 1703, 1704],
        "test_policy": "SEALED_NO_SELECTION_DECODE_INFERENCE_METRIC_OR_TUNING",
        "cohorts": {
            name: sha(report / "TRAINING_MANIFESTS" / f"{name}.json")
            for name in ["S1", "DEV_MODEL_SELECTION1024"]
        },
        "feature_config_sha256": sha(report / "FEATURE_QUALIFICATION_CONFIG.json"),
        "feature_manifest_sha256": sha(report / "features-v1/manifest.json"),
        "historical_pins": {
            "ra01_index": sha(RA1 / "EVIDENCE/sample_index.jsonl"),
            "ra03_feature_manifest": sha(RA3 / "features-v2/manifest.json"),
            "ra02_annotation_manifest": sha(
                RA2 / "cpu-baseline-v1/engine/annotations-validation/manifest.json"
            ),
            "b_seeds": {
                str(seed): {
                    "result": sha(
                        RA3 / f"TRAINING_RESULTS/b-s1-s{seed}-masked-mean-pair/result.json"
                    ),
                    "checkpoint": sha(
                        RA3 / f"TRAINING_RESULTS/b-s1-s{seed}-masked-mean-pair/head.pt"
                    ),
                }
                for seed in [1702, 1703, 1704]
            },
        },
        "model_selection": {
            "families": ["E2", "E3", "E4"],
            "scope": "train-only development shared3seed selected points",
            "same_registered_recall_floors": True,
            "order": [
                "mean balanced_accuracy",
                "mean Put precision with nonzero mean recall",
                "mean macroF1",
                "mean temporalF1",
                "lower trainable parameter count",
                "family identifier",
            ],
            "export_seed": 1702,
            "no_best_seed_selection": True,
            "no_automatic_default_promotion": True,
        },
        "source_hashes": {
            path.relative_to(HERE).as_posix(): sha(path)
            for path in [Path(__file__), HERE / "packages/retailaction_reliable_model/__init__.py"]
        },
        "hypotheses": {
            "E0": "Historical RA03 B replay; no baseline retraining or threshold edits",
            "E1": "F1 directional16x2x2x6 features with1152dims, existing B event-head/loss/capacity, CPU30epochs; compare representation at fixedthreshold",
            "E2": "F0 plus balanced explicit presenceMLP, event head frozen from each matching RA03B seed; isolate background gate on unchanged events",
            "E3": "F1 plus balanced presence on frozen E1 events, only if E1 or E2 development evidence beneficial",
            "E4": "Selftrained RGB16x64 sharedframeCNN/TCN and joint event/presence, GPU12epochs, prospective combined representation/background research",
            "F2": "External X3D weight permission NOT_VERIFIED; NOT_RUN",
        },
        "training": {
            "event_epochs": 30,
            "presence_epochs": 100,
            "video_epochs": 12,
            "batch_size": 32,
            "video_batch_size": 2,
            "video_accumulation": 16,
            "event_lr": 0.003,
            "presence_lr": 0.003,
            "video_lr": 0.001,
            "optimizer": "Adam",
            "checkpoint": "final epoch only",
            "event_loss": "unchanged RA03 B set loss + focal clip auxiliary",
            "presence_loss": "BCEWithLogits pos_weight=fit_negative/fit_positive, weight1; fitting annotations only",
            "video_amp_training": True,
            "video_execution": "fresh GPU process per seed; explicit CUDA phase synchronization",
            "export_inference": "FP32, featurebatch32/rawbatch2, same-device replay",
            "augmentations": "NONE; no time reversal, spatial transform or sample duplication",
        },
        "thresholds": {
            "presence": [None] + [i / 20 for i in range(1, 20)],
            "event": [0.3, 0.5, 0.7],
            "comparison": "fixed gate.50/event.30; ungated/event.30; event-only at selected eventcut; selected shared grid",
            "selection_scope": "DEV_MODEL_SELECTION1024 train only; never original validation",
            "mean_sensitivity_floor": 0.75,
            "each_seed_sensitivity_floor": 0.70,
            "objective": [
                "mean exported-event balanced_accuracy",
                "mean Put precision when mean Put recall>0",
                "mean macroF1",
                "mean temporalF1",
                "closest gate.50",
                "closest event.30",
                "smaller gate",
                "smaller event",
            ],
            "infeasible": "retain fixed operating point and label selection infeasible; do not relax floors",
            "inclusive": True,
            "tie_precision": "float64 registered decimal cuts; incumbent eventserializer for exported records",
        },
        "conditional_E3": "E1 train-dev mean macro greater than frozen B dev mean OR E2 selected dev balanced greater than B dev mean; no validation criterion",
        "multiview": "NOT_SCHEDULED unless train-dev winner improves balanced and Put precision without macro/temporal loss vs matched historical B; requires separate prospective record before runs",
        "promotion": "RA02 stays default unless separate multiobjective Lead+QA review approves; report negative results",
        "resources": {
            "max_total_disk_bytes": 38 * 1024**3,
            "max_parent_ram_bytes": 3 * 1024**3,
            "max_vram_reserved_bytes": int(3.6 * 1024**3),
            "per_run_wall_seconds": 1200,
            "matrix_wall_seconds": 3600,
            "cuda_oom_policy": "abort and preserve failure, require explicit new profile registry; no silent input/batch changes",
        },
        "scope_note": "Natural original1277 validation is repeated development validation; not official/unbiased benchmark; normalized-u only",
        "qualified_families": ["E1", "E2", "E3"],
        "blocked_families": {
            "E4": "Exact CUDA worker cublasCreate failed; no full candidate run permitted"
        },
    }
    write(report / "EXPERIMENT_REGISTRY.json", config)
    print(json.dumps({"registry_sha256": sha(report / "EXPERIMENT_REGISTRY.json")}), flush=True)


def verified(report, pin):
    if not pin or sha(report / "EXPERIMENT_REGISTRY.json") != pin:
        raise ValueError("REGISTRY_PIN_MISMATCH")
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    for name, digest in registry["source_hashes"].items():
        if sha(HERE / name) != digest:
            raise ValueError("SOURCE_DRIFT")
    for name, digest in registry["cohorts"].items():
        if sha(report / "TRAINING_MANIFESTS" / f"{name}.json") != digest:
            raise ValueError("COHORT_DRIFT")
    if sha(report / "features-v1/manifest.json") != registry["feature_manifest_sha256"]:
        raise ValueError("FEATURE_MANIFEST_DRIFT")
    if sha(report / "FEATURE_QUALIFICATION_CONFIG.json") != registry["feature_config_sha256"]:
        raise ValueError("FEATURE_CONFIG_DRIFT")
    pins = registry["historical_pins"]
    for path, digest in [
        (RA1 / "EVIDENCE/sample_index.jsonl", pins["ra01_index"]),
        (RA3 / "features-v2/manifest.json", pins["ra03_feature_manifest"]),
        (
            RA2 / "cpu-baseline-v1/engine/annotations-validation/manifest.json",
            pins["ra02_annotation_manifest"],
        ),
    ]:
        if sha(path) != digest:
            raise ValueError("HISTORICAL_INPUT_DRIFT")
    return registry


def context(report, registry):
    manifest = read(report / "features-v1/manifest.json")
    if sha(report / "features-v1/manifest.json") != registry["feature_manifest_sha256"]:
        raise ValueError("FEATURE_MANIFEST_DRIFT")
    if (
        manifest["dataset_revision"] != REVISION
        or manifest["test_selected"] is not False
        or manifest["keys"] != read(RA3 / "features-v2/manifest.json")["keys"]
    ):
        raise ValueError("FEATURE_SCOPE_DRIFT")
    # Each model reads the exact immutable cache bytes, irrespective of the extraction runtime.
    for name, item in manifest["files"].items():
        if sha(report / "features-v1" / name) != item["sha256"]:
            raise ValueError("FEATURE_CACHE_DRIFT")
    arrays = {
        name: np.load(report / "features-v1" / name, mmap_mode="r", allow_pickle=False)
        for name in ["F0.npy", "F1.npy", "rgb16.npy"]
    }
    if arrays["rgb16.npy"].dtype != np.uint8:
        raise ValueError("RAW_CACHE_DTYPE")
    lookup = {tuple(key): i for i, key in enumerate(manifest["keys"])}
    fit = read(report / "TRAINING_MANIFESTS/S1.json")["sample_ids"]
    dev = read(report / "TRAINING_MANIFESTS/DEV_MODEL_SELECTION1024.json")["sample_ids"]
    val = read(RA2 / "cpu-baseline-v1/selection.json")["validation_sample_ids"]
    if set(fit) & set(dev):
        raise ValueError("FITTING_DEVELOPMENT_LEAKAGE")
    ids = {"fitting": fit, "development": dev, "validation": val}
    positions = {
        scope: np.array(
            [lookup[("validation" if scope == "validation" else "train", sid)] for sid in names]
        )
        for scope, names in ids.items()
    }
    rows = {}
    with (RA1 / "EVIDENCE/sample_index.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] == "train" and row["sample_id"] in set(fit):
                rows[row["sample_id"]] = row
    return manifest, arrays, ids, positions, [rows[sid]["labels"] for sid in fit]


def configure(seed):
    torch.set_num_threads(2)
    torch.manual_seed(seed)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True


def infer(model, kind, arrays, positions):
    device = "cuda" if kind == "video" else "cpu"
    batch = 2 if kind == "video" else 32
    model.eval()
    collected = []
    start = time.perf_counter()
    with torch.inference_mode():
        for offset in range(0, len(positions), batch):
            selected = positions[offset : offset + batch]
            values = (
                np.array(arrays[selected], copy=True)
                if kind == "video"
                else pooled(arrays[selected])
            )
            output = model(torch.from_numpy(values).to(device))
            collected.append({key: value.float().cpu().numpy() for key, value in output.items()})
    if device == "cuda":
        torch.cuda.synchronize()
    return {
        key: np.concatenate([row[key] for row in collected]) for key in collected[0]
    }, time.perf_counter() - start


def train_one(report, registry, env, family, seed, smoke=False):
    _manifest, arrays, ids, positions, labels = env
    kind = "video" if family == "E4" else "event" if family == "E1" else "gated"
    feature = "rgb16.npy" if kind == "video" else "F0.npy" if family == "E2" else "F1.npy"
    target = (
        report
        / ("GATE_F_SMOKE_CPU_APPROVED" if smoke else "TRAINING_RESULTS")
        / f"{family.lower()}-s{seed}"
    )
    target.mkdir(parents=True, exist_ok=False)
    start = time.perf_counter()
    configure(seed)
    model = make(kind)
    event_origin = None
    if family in ("E2", "E3"):
        if family == "E2":
            origin = RA3 / f"TRAINING_RESULTS/b-s1-s{seed}-masked-mean-pair"
            result = read(origin / "result.json")
            pin = registry["historical_pins"]["b_seeds"][str(seed)]
            if (
                sha(origin / "result.json") != pin["result"]
                or sha(origin / "head.pt") != pin["checkpoint"]
            ):
                raise ValueError("HISTORICAL_MODEL_DRIFT")
            old, _ = load_ra03(origin / "head.pt", result["checkpoint_sha256"])
            event_origin = {
                "path": str(origin / "head.pt"),
                "sha256": result["checkpoint_sha256"],
                "source": "RA03_B_FROZEN",
            }
        else:
            origin = report / f"TRAINING_RESULTS/e1-s{seed}"
            result = read(origin / "result.json")
            old, _ = load(origin / "model.pt", result["checkpoint_sha256"])
            event_origin = {
                "path": str(origin / "model.pt"),
                "sha256": result["checkpoint_sha256"],
                "source": "RA04_E1_FROZEN",
            }
        model.event.load_state_dict(old.state_dict(), strict=True)
    selected = np.arange(len(labels))
    if smoke:
        selected = []
        for category in ["touch", "put", "take", "none"]:
            selected.extend(
                [
                    i
                    for i, sample in enumerate(labels)
                    if (
                        not sample
                        if category == "none"
                        else any(e["label"] == category for e in sample)
                    )
                    and i not in selected
                ][:2]
            )
        selected = np.array(selected[:8])
    fit_positions = positions["fitting"][selected]
    fit_labels = [labels[i] for i in selected]
    weights, counts = class_weights(fit_labels)
    alpha = clip_alpha(fit_labels)
    truth = np.array([bool(events) for events in fit_labels], dtype=np.float32)
    neg = int((truth == 0).sum())
    pos = int((truth == 1).sum())
    if kind != "event" and (not neg or not pos):
        raise ValueError("PRESENCE_FITTING_SUPPORT_REQUIRED")
    positive_weight = neg / pos if pos else 1.0
    device = "cuda" if kind == "video" else "cpu"
    if kind == "video" and not torch.cuda.is_available():
        raise RuntimeError("GPU_GATE_CLOSED")
    model = model.to(device)
    if device == "cuda":
        torch.cuda.synchronize()
    if device == "cuda":
        torch.cuda.reset_peak_memory_stats()
    settings = registry["training"]
    lr = (
        settings["video_lr"]
        if kind == "video"
        else settings["presence_lr"]
        if kind == "gated"
        else settings["event_lr"]
    )
    epochs = (
        2
        if smoke
        else settings["video_epochs"]
        if kind == "video"
        else settings["presence_epochs"]
        if kind == "gated"
        else settings["event_epochs"]
    )
    batch = settings["video_batch_size"] if kind == "video" else settings["batch_size"]
    accumulation = settings["video_accumulation"] if kind == "video" else 1
    optimizer = torch.optim.Adam([p for p in model.parameters() if p.requires_grad], lr=lr)
    scaler = torch.amp.GradScaler("cuda", enabled=kind == "video")
    rng = np.random.default_rng(seed)
    history = []
    for epoch in range(epochs):
        model.train()
        order = rng.permutation(len(fit_labels))
        optimizer.zero_grad(set_to_none=True)
        losses = []
        batches = list(range(0, len(order), batch))
        for step, offset in enumerate(batches):
            if (
                time.perf_counter() - start > registry["resources"]["per_run_wall_seconds"]
                or memory() > registry["resources"]["max_parent_ram_bytes"]
            ):
                raise RuntimeError("RUN_RESOURCE_BUDGET")
            local = order[offset : offset + batch]
            raw = arrays[feature][fit_positions[local]]
            x = torch.from_numpy(np.array(raw, copy=True) if kind == "video" else pooled(raw)).to(
                device
            )
            if device == "cuda":
                torch.cuda.synchronize()
            with torch.autocast("cuda", dtype=torch.float16, enabled=kind == "video"):
                output = model(x) if kind != "gated" else {"presence_logits": model.presence(x)}
            output = {key: value.float() for key, value in output.items()}
            if device == "cuda":
                torch.cuda.synchronize()
            batch_labels = [fit_labels[int(i)] for i in local]
            with torch.autocast("cuda", enabled=False):
                loss = (
                    research_loss(output, batch_labels, "masked_mean_pair", weights, "B", alpha)
                    if kind != "gated"
                    else output["presence_logits"].sum() * 0
                )
                if kind != "event":
                    target_presence = torch.as_tensor(truth[local], device=device)
                    loss = loss + nn.functional.binary_cross_entropy_with_logits(
                        output["presence_logits"],
                        target_presence,
                        pos_weight=torch.tensor(positive_weight, device=device),
                    )
            if not torch.isfinite(loss):
                raise RuntimeError("NONFINITE_LOSS")
            if device == "cuda":
                torch.cuda.synchronize()
            # Last accumulation group uses its actual number of microbatches.
            group_start = (step // accumulation) * accumulation
            group_size = min(accumulation, len(batches) - group_start)
            scaler.scale(loss / group_size).backward()
            if device == "cuda":
                torch.cuda.synchronize()
            if (step + 1) % accumulation == 0 or step + 1 == len(batches):
                scaler.unscale_(optimizer)
                gradients = [p.grad for p in model.parameters() if p.grad is not None]
                if not gradients or not all(torch.isfinite(g).all() for g in gradients):
                    raise RuntimeError("NONFINITE_GRADIENT")
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad(set_to_none=True)
                if device == "cuda":
                    torch.cuda.synchronize()
            losses.append(float(loss.detach().cpu()))
            if (
                kind == "video"
                and torch.cuda.max_memory_reserved()
                > registry["resources"]["max_vram_reserved_bytes"]
            ):
                raise RuntimeError("VRAM_BUDGET")
        history.append({"epoch": epoch + 1, "loss": float(np.mean(losses))})
        if kind == "video" or epoch % 10 == 9:
            print(
                json.dumps(
                    {
                        "run": target.name,
                        "epoch": epoch + 1,
                        "loss": history[-1]["loss"],
                        "wall_s": time.perf_counter() - start,
                    }
                ),
                flush=True,
            )
    metadata = {
        "registry_sha256": sha(report / "EXPERIMENT_REGISTRY.json"),
        "feature_manifest_sha256": sha(report / "features-v1/manifest.json"),
        "family": family,
        "seed": seed,
        "feature": feature,
        "kind": kind,
        "event_origin": event_origin,
        "fitting_samples": len(fit_labels),
        "fit_manifest_sha256": sha(report / "TRAINING_MANIFESTS/S1.json"),
        "source_hashes": registry["source_hashes"],
    }
    checkpoint = target / "model.pt"
    digest = save(checkpoint, model, kind, metadata)
    before, _ = infer(model, kind, arrays[feature], fit_positions[: min(8, len(fit_positions))])
    restored, _ = load(checkpoint, digest, device)
    after, _ = infer(restored, kind, arrays[feature], fit_positions[: min(8, len(fit_positions))])
    if not all(np.array_equal(value, after[key]) for key, value in before.items()):
        raise RuntimeError("CHECKPOINT_REPLAY_NOT_EXACT")
    inference = {}
    if not smoke:
        for scope in ["development", "validation"]:
            output, elapsed = infer(restored, kind, arrays[feature], positions[scope])
            np.savez_compressed(target / f"{scope}-raw.npz", **output)
            inference[scope] = {
                "sample_ids": ids[scope],
                "arrays_sha256": sha(target / f"{scope}-raw.npz"),
                "head_or_model_inference_wall_s": elapsed,
                "includes_decode": False,
                "inference_batch_size": 2 if kind == "video" else 32,
                "precision": "FP32",
            }
    if device == "cuda":
        torch.cuda.synchronize()
    result = {
        "asset_class": "real",
        "status": "PASS",
        "family": family,
        "seed": seed,
        "kind": kind,
        "feature": feature,
        "checkpoint_sha256": digest,
        "parameters_total": sum(p.numel() for p in model.parameters()),
        "parameters_trainable": sum(p.numel() for p in model.parameters() if p.requires_grad),
        "metadata": metadata,
        "training_history": history,
        "presence_positive_weight": positive_weight if kind != "event" else None,
        "query_class_support": dict(zip(["take", "put", "touch", "null"], counts)),
        "fitting_samples": len(fit_labels),
        "device": device,
        "training_amp": kind == "video",
        "peak_parent_ram_bytes": memory(),
        "peak_vram_allocated_bytes": int(torch.cuda.max_memory_allocated())
        if device == "cuda"
        else None,
        "peak_vram_reserved_bytes": int(torch.cuda.max_memory_reserved())
        if device == "cuda"
        else None,
        "checkpoint_roundtrip_exact": True,
        "wall_s": time.perf_counter() - start,
        "inference": inference,
        "test_used": False,
        "augmentation": "NONE",
    }
    write(target / "result.json", result)
    print(
        json.dumps(
            {
                "run": target.name,
                "status": "PASS",
                "wall_s": result["wall_s"],
                "peak_ram": result["peak_parent_ram_bytes"],
                "peak_vram": result["peak_vram_allocated_bytes"],
            }
        ),
        flush=True,
    )
    return result


def annotations(report, scope, ids):
    if scope == "validation":
        root = RA2 / "cpu-baseline-v1/engine"
        name = "annotations-validation"
        return load_bundle(
            root,
            name,
            source_type="ANNOTATION",
            expected_manifest_sha256=sha(root / name / "manifest.json"),
        ).records
    from packages.retailaction_source import RetailActionSource

    source = RetailActionSource(
        Path("D:/RetailAction"),
        RA2 / "data/retailaction.sqlite3",
        RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        RA1 / "EVIDENCE/sample_index.jsonl",
    )
    truth = []
    dataset = {"id": "RetailAction", "revision": REVISION, "split": "train"}
    for sid in ids:
        item = source.inspect_sample("train", sid)
        truth.extend(
            annotation_events(
                source.read_metadata("train", sid),
                {"dataset": dataset, "sample_id": sid},
                {
                    "metadata_sha256": item["metadata_sha256"],
                    "archive_sha256": item["archive_sha256"],
                    "member_path": item["metadata_path"],
                },
            )
        )
    return truth


def records_from(raw, ids, model_ref, gate, event_cut, split):
    rows, _ = prediction_records(raw, ids, "masked_mean_pair", model_ref, event_cut)
    if gate is not None:
        if "presence_logits" not in raw:
            raise ValueError("PRESENCE_MODEL_REQUIRED")
        logits = raw["presence_logits"].astype(np.float64)
        probability = 1 / (1 + np.exp(-np.clip(logits, -700, 700)))
        passed = {sid for sid, p in zip(ids, probability) if float(p) >= gate}
        rows = [row for row in rows if row["sample_id"] in passed]
    for row in rows:
        row["dataset"]["split"] = split
    return rows


def compact_metrics(raw, ids, truth, gate, event_cut):
    logits = raw["logits"].astype(np.float64)
    ex = np.exp(logits - logits.max(-1, keepdims=True))
    prob = ex / ex.sum(-1, keepdims=True)
    category = prob.argmax(-1)
    score = prob.max(-1)
    # Match incumbent float32 softmax rounding before Python-decimal comparisons.
    prob = torch.softmax(torch.from_numpy(raw["logits"]), dim=-1).numpy().astype(np.float64)
    category = prob.argmax(-1)
    score = prob.max(-1)
    keep = (category != 3) & (score >= event_cut)
    if gate is not None:
        value = raw["presence_logits"].astype(np.float64)
        keep &= (1 / (1 + np.exp(-np.clip(value, -700, 700))) >= gate)[:, None]
    predicted = np.stack([np.any(keep & (category == i), axis=1) for i in range(3)], axis=1)
    actual = np.zeros((len(ids), 3), dtype=bool)
    lookup = {sid: i for i, sid in enumerate(ids)}
    for row in truth:
        actual[lookup[row["sample_id"]], ["take", "put", "touch"].index(row["action_class"])] = True
    ap = actual.any(1)
    pp = predicted.any(1)
    tp = int((ap & pp).sum())
    tn = int((~ap & ~pp).sum())
    fp = int((~ap & pp).sum())
    fn = int((ap & ~pp).sum())
    recall = tp / max(tp + fn, 1)
    specificity = tn / max(tn + fp, 1)
    per_class = {}
    for i, name in enumerate(["take", "put", "touch"]):
        ctp = int((actual[:, i] & predicted[:, i]).sum())
        cfp = int((~actual[:, i] & predicted[:, i]).sum())
        cfn = int((actual[:, i] & ~predicted[:, i]).sum())
        per_class[name] = {
            "precision": ctp / max(ctp + cfp, 1),
            "recall": ctp / max(ctp + cfn, 1),
            "f1": 2 * ctp / max(2 * ctp + cfp + cfn, 1),
            "tp": ctp,
            "fp": cfp,
            "fn": cfn,
        }
    return {
        "presence": {
            "tp": tp,
            "tn": tn,
            "fp": fp,
            "fn": fn,
            "recall": recall,
            "specificity": specificity,
            "balanced_accuracy": (recall + specificity) / 2,
            "f1": 2 * tp / max(2 * tp + fp + fn, 1),
            "fpr": fp / max(tn + fp, 1),
        },
        "per_class": per_class,
        "macro_f1": float(np.mean([v["f1"] for v in per_class.values()])),
    }


def scope_of(name):
    return {
        "id": "RetailAction",
        "revision": REVISION,
        "split": "validation" if name == "validation" else "train",
    }


def check_run(target, receipt, ids, family, seed):
    if sha(target / "result.json") != receipt["result_sha256"]:
        raise ValueError("RUN_RESULT_DRIFT")
    result = read(target / "result.json")
    if result["family"] != family or result["seed"] != seed or result["test_used"] is not False:
        raise ValueError("RUN_SCOPE_DRIFT")
    if (
        sha(target / "model.pt") != receipt["checkpoint_sha256"]
        or result["checkpoint_sha256"] != receipt["checkpoint_sha256"]
    ):
        raise ValueError("RUN_CHECKPOINT_DRIFT")
    for scope in ["development", "validation"]:
        if result["inference"][scope]["sample_ids"] != ids[scope]:
            raise ValueError("RUN_SAMPLE_ORDER_DRIFT")
        if sha(target / f"{scope}-raw.npz") != result["inference"][scope]["arrays_sha256"]:
            raise ValueError("RUN_ARRAY_DRIFT")
    return result


def evaluate_family(report, registry, env, family, training_pin):
    _, _, ids, _, _ = env
    dev_truth = annotations(report, "development", ids["development"])
    validation_truth = annotations(report, "validation", ids["validation"])
    runs = []
    seal_path = report / f"TRAINING_RESULTS/{family.lower()}-training-seal.json"
    if sha(seal_path) != training_pin:
        raise ValueError("TRAINING_SEAL_DRIFT")
    receipts = read(seal_path)["runs"]
    for seed in registry["seeds"]:
        target = report / f"TRAINING_RESULTS/{family.lower()}-s{seed}"
        result = check_run(target, receipts[str(seed)], ids, family, seed)
        raw = {
            scope: dict(np.load(target / f"{scope}-raw.npz", allow_pickle=False))
            for scope in ["development", "validation"]
        }
        runs.append((target, result, raw))
    grid = []
    gates = [None] if family == "E1" else registry["thresholds"]["presence"]
    events = [0.3] if family == "E1" else registry["thresholds"]["event"]
    for gate in gates:
        for cut in events:
            values = [
                compact_metrics(raw["development"], ids["development"], dev_truth, gate, cut)
                for _, _, raw in runs
            ]
            eligible = (
                all(
                    v["presence"]["recall"] >= registry["thresholds"]["each_seed_sensitivity_floor"]
                    for v in values
                )
                and np.mean([v["presence"]["recall"] for v in values])
                >= registry["thresholds"]["mean_sensitivity_floor"]
            )
            key = [
                float(np.mean([v["presence"]["balanced_accuracy"] for v in values])),
                float(np.mean([v["per_class"]["put"]["precision"] for v in values]))
                if np.mean([v["per_class"]["put"]["recall"] for v in values]) > 0
                else 0.0,
                float(np.mean([v["macro_f1"] for v in values])),
            ]
            grid.append(
                {
                    "presence_threshold": gate,
                    "event_threshold": cut,
                    "eligible": bool(eligible),
                    "key_prefix": key,
                    "metrics": values,
                }
            )
    feasible = [row for row in grid if row["eligible"]]
    if feasible:
        best_prefix = max(tuple(row["key_prefix"]) for row in feasible)
        tied = [row for row in feasible if tuple(row["key_prefix"]) == best_prefix]
        for row in tied:
            temporal = []
            for _, result, raw in runs:
                ref = model_ref(report, result)
                rows = records_from(
                    raw["development"],
                    ids["development"],
                    ref,
                    row["presence_threshold"],
                    row["event_threshold"],
                    "train",
                )
                value = evaluate_events(
                    rows,
                    dev_truth,
                    scope_of("development"),
                    sample_ids=ids["development"],
                    tiou_threshold=0.5,
                    point_threshold=None,
                )
                temporal.append(value["temporal"]["micro"]["f1"])
            row["mean_temporal_f1"] = float(np.mean(temporal))
        selected = max(
            tied,
            key=lambda row: (
                row["mean_temporal_f1"],
                -abs(
                    (row["presence_threshold"] if row["presence_threshold"] is not None else -1)
                    - 0.5
                ),
                -abs(row["event_threshold"] - 0.3),
                -(row["presence_threshold"] if row["presence_threshold"] is not None else -1),
                -row["event_threshold"],
            ),
        )
        reason = "REGISTERED_TRAIN_DEV_SELECTION"
    else:
        selected = next(
            row
            for row in grid
            if row["presence_threshold"] == (None if family == "E1" else 0.5)
            and row["event_threshold"] == 0.3
        )
        reason = "INFEASIBLE_FLOORS_FIXED_RETAINED"
    decision = {
        "asset_class": "real",
        "family": family,
        "selection_scope": "train/DEV_MODEL_SELECTION1024",
        "used_validation": False,
        "selected": selected,
        "status": reason,
        "grid": grid,
        "registry_sha256": sha(report / "EXPERIMENT_REGISTRY.json"),
    }
    write(report / f"VALIDATION_RESULTS/{family.lower()}-selection.json", decision)
    for target, result, raw in runs:
        variants = {
            "ungated": (None, 0.3),
            "fixed": (None if family == "E1" else 0.5, 0.3),
            "event_only_selected": (None, selected["event_threshold"]),
            "selected": (selected["presence_threshold"], selected["event_threshold"]),
        }
        for scope, truth in [("development", dev_truth), ("validation", validation_truth)]:
            for name, (gate, cut) in variants.items():
                rows = records_from(
                    raw[scope],
                    ids[scope],
                    model_ref(report, result),
                    gate,
                    cut,
                    scope_of(scope)["split"],
                )
                metrics = evaluate_events(
                    rows,
                    truth,
                    scope_of(scope),
                    sample_ids=ids[scope],
                    tiou_threshold=0.5,
                    point_threshold=None,
                )
                supplemental = compact_metrics(raw[scope], ids[scope], truth, gate, cut)
                if (
                    metrics["presence"]["tp"] != supplemental["presence"]["tp"]
                    or metrics["presence"]["fp"] != supplemental["presence"]["fp"]
                ):
                    raise RuntimeError("SERIALIZATION_THRESHOLD_DRIFT")
                ungated = compact_metrics(raw[scope], ids[scope], truth, None, cut)
                metrics["reliability"] = {
                    **supplemental,
                    "gate_caused_positive_fn": supplemental["presence"]["fn"]
                    - ungated["presence"]["fn"],
                    "gate_removed_negative_fp": ungated["presence"]["fp"]
                    - supplemental["presence"]["fp"],
                    "operating_point": {"presence": gate, "event": cut},
                    "proposal_count": len(rows),
                    "qualification": "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST"
                    if scope == "validation"
                    else "TRAIN_ONLY_DEVELOPMENT",
                }
                write(target / f"{scope}-{name}-evaluation.json", metrics)
                publish_bundle(
                    target / "engine",
                    scope + "-" + name,
                    rows,
                    dataset=scope_of(scope),
                    sample_ids=ids[scope],
                    source_type="PREDICTION",
                    coverage={sid: "PROCESSED" for sid in ids[scope]},
                    model=model_ref(report, result),
                )
    print(
        json.dumps(
            {
                "family": family,
                "selection": {
                    key: selected[key]
                    for key in ["presence_threshold", "event_threshold", "key_prefix"]
                },
                "status": reason,
            }
        ),
        flush=True,
    )


def model_ref(report, result):
    return {
        "revision": f"ra04-{result['family'].lower()}-s{result['seed']}",
        "checkpoint_sha256": result["checkpoint_sha256"],
        "preprocess_sha256": sha(report / "FEATURE_QUALIFICATION_CONFIG.json"),
        "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
    }


def execute(report, registry, command):
    env = context(report, registry)
    if command == "smoke":
        for family in ["E1", "E2"]:
            train_one(report, registry, env, family, 1702, True)
        write(
            report / "GATE_F.json",
            {
                "asset_class": "real",
                "status": "PASS_WITH_WARNINGS",
                "representations": ["F1"],
                "qualified_families": registry["qualified_families"],
                "blocked_families": registry["blocked_families"],
                "external_pretrained_used": False,
                "source_hashes": registry["source_hashes"],
                "smoke_only_no_scientific_metrics": True,
            },
        )
        return
    if read(report / "GATE_F.json")["status"] not in ("PASS", "PASS_WITH_WARNINGS"):
        raise RuntimeError("GATE_F_CLOSED")
    families = ["E1", "E2"] if command == "main" else ["E3"]
    if command == "combined":
        decision = read(report / "VALIDATION_RESULTS/e2-selection.json")
        selected = decision["selected"]["key_prefix"][0]
        olddev = []
        for seed in registry["seeds"]:
            value = read(
                RA3 / f"TRAINING_RESULTS/b-s1-s{seed}-masked-mean-pair/development-evaluation.json"
            )["presence"]
            olddev.append((value["recall"] + value["tn"] / (value["tn"] + value["fp"])) / 2)
        e1 = read(report / "VALIDATION_RESULTS/e1-selection.json")["selected"]["key_prefix"][2]
        baseline_macro = np.mean(
            [
                read(
                    RA3
                    / f"TRAINING_RESULTS/b-s1-s{seed}-masked-mean-pair/development-evaluation.json"
                )["clip_classification"]["macro"]["f1"]
                for seed in registry["seeds"]
            ]
        )
        if not (selected > float(np.mean(olddev)) or e1 > baseline_macro):
            write(
                report / "E3_NOT_RUN.json",
                {
                    "asset_class": "real",
                    "reason": "Registered development criterion not met",
                    "used_validation": False,
                },
            )
            return
    begin = time.perf_counter()
    for family in families:
        if family not in registry["qualified_families"]:
            raise RuntimeError("FAMILY_NOT_QUALIFIED")
        receipts = {}
        for seed in registry["seeds"]:
            if time.perf_counter() - begin > registry["resources"]["matrix_wall_seconds"]:
                raise RuntimeError("MATRIX_WALL_BUDGET")
            if family == "E4":
                subprocess.run(
                    [
                        sys.executable,
                        str(Path(__file__).resolve()),
                        "worker",
                        "--family",
                        family,
                        "--seed",
                        str(seed),
                        "--report",
                        str(report),
                        "--registry-sha",
                        sha(report / "EXPERIMENT_REGISTRY.json"),
                    ],
                    check=True,
                    timeout=1320,
                )
                result = read(report / f"TRAINING_RESULTS/e4-s{seed}/result.json")
            else:
                result = train_one(report, registry, env, family, seed)
            receipts[str(seed)] = {
                "result_sha256": sha(
                    report / f"TRAINING_RESULTS/{family.lower()}-s{seed}/result.json"
                ),
                "checkpoint_sha256": result["checkpoint_sha256"],
            }
        seal_path = report / f"TRAINING_RESULTS/{family.lower()}-training-seal.json"
        write(
            seal_path,
            {
                "asset_class": "real",
                "family": family,
                "runs": receipts,
                "registry_sha256": sha(report / "EXPERIMENT_REGISTRY.json"),
            },
        )
        evaluate_family(report, registry, env, family, sha(seal_path))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["freeze", "smoke", "main", "combined", "worker"])
    parser.add_argument("--family", choices=["E4"])
    parser.add_argument("--seed", type=int, choices=[1702, 1703, 1704])
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--registry-sha")
    args = parser.parse_args()
    if args.command == "freeze":
        freeze(args.report)
    else:
        registry = verified(args.report, args.registry_sha)
        if args.command == "worker":
            if args.family in registry["blocked_families"]:
                raise RuntimeError("FAMILY_EXECUTION_BLOCKED")
            if args.family != "E4" or args.seed is None:
                parser.error("Worker requires registered family/seed")
            if not args.smoke and read(args.report / "GATE_F.json")["status"] != "PASS":
                raise RuntimeError("GATE_F_CLOSED")
            train_one(
                args.report,
                registry,
                context(args.report, registry),
                args.family,
                args.seed,
                args.smoke,
            )
        else:
            execute(args.report, registry, args.command)
