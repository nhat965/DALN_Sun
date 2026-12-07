"""Frozen-protocol CPU baseline; RetailAction only, no test inference or external weights."""

import argparse
import collections
import ctypes
import hashlib
import json
import sys
import tempfile
import time
from ctypes import wintypes
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import cv2
import numpy as np
import torch

from packages.retailaction_evaluation import evaluate_b0, evaluate_clip_scores, evaluate_events
from packages.retailaction_events import (
    annotation_events,
    publish_bundle,
    validate_event,
)
from packages.retailaction_model import (
    EventHead,
    class_weights,
    fingerprint,
    fuse_features,
    grid_features,
    load_checkpoint,
    predict_arrays,
    prediction_records,
    save_checkpoint,
    set_loss,
)
from packages.retailaction_source import RetailActionSource

CANONICAL = Path("D:/Đồ án liên ngành")
RA1 = CANONICAL / "reports/generated/ra-01-retailaction"


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")
    )


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def peak_memory():
    class Memory(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (key, ctypes.c_size_t)
            for key in ("PeakWorkingSetSize", "WorkingSetSize", "a", "b", "c", "d", "e", "f")
        ]

    value = Memory()
    value.cb = ctypes.sizeof(value)
    handle = ctypes.windll.kernel32.GetCurrentProcess
    handle.restype = wintypes.HANDLE
    func = ctypes.windll.psapi.GetProcessMemoryInfo
    func.argtypes = [wintypes.HANDLE, ctypes.POINTER(Memory), wintypes.DWORD]
    if not func(handle(), ctypes.byref(value), value.cb):
        raise RuntimeError("MEMORY_MEASUREMENT_FAILED")
    return value.PeakWorkingSetSize


def decode_features(encoded, scratch):
    # One short clip at a time; only image-derived features are cached.
    with tempfile.NamedTemporaryFile(dir=scratch, suffix=".mp4", delete=False) as stream:
        path = Path(stream.name)
        stream.write(encoded)
    try:
        capture = cv2.VideoCapture(str(path))
        small = []
        while True:
            okay, frame = capture.read()
            if not okay:
                break
            small.append(cv2.cvtColor(cv2.resize(frame, (64, 64)), cv2.COLOR_BGR2RGB))
        capture.release()
        if not small:
            raise ValueError("VIDEO_DECODE_FAILURE")
        indices = np.linspace(0, len(small) - 1, 8).round().astype(int)
        return (
            grid_features(np.stack([small[index] for index in indices])),
            indices.tolist(),
            len(small),
        )
    finally:
        if path.resolve().is_relative_to(scratch.resolve()):
            path.unlink(missing_ok=True)


def cohort(ra1_index, maximum):
    training = []
    validation = []
    # The test split is neither selected nor decoded/evaluated.
    with ra1_index.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] == "train":
                training.append(row)
            elif row["split"] == "validation":
                validation.append(row)
    training.sort(key=lambda row: row["sample_id"])
    validation.sort(key=lambda row: row["sample_id"])
    strata = {key: [] for key in ("touch", "put_without_touch", "negative", "take_only")}
    for row in training:
        labels = {event["label"] for event in row["labels"]}
        key = (
            "touch"
            if "touch" in labels
            else "put_without_touch"
            if "put" in labels
            else "negative"
            if not labels
            else "take_only"
        )
        strata[key].append(row)
    selected = [row for rows in strata.values() for row in rows[:maximum]]
    assert len({row["sample_id"] for row in selected}) == len(selected)
    return training, selected, validation, strata


def train_head(features, labels, view, config, weights):
    torch.manual_seed(config["seed"])
    model = EventHead(config["hidden"], config["queries"])
    optimizer = torch.optim.Adam(model.parameters(), lr=config["learning_rate"])
    rng = np.random.default_rng(config["seed"])
    history = []
    max_gradient = 0
    for epoch in range(config["epochs"]):
        model.train()
        order = rng.permutation(len(features))
        losses = []
        for offset in range(0, len(order), config["batch_size"]):
            batch = order[offset : offset + config["batch_size"]]
            optimizer.zero_grad(set_to_none=True)
            output = model(torch.from_numpy(features[batch]))
            loss = set_loss(output, [labels[int(i)] for i in batch], view, weights)
            loss.backward()
            gradient = float(
                sum(p.grad.abs().sum().item() for p in model.parameters() if p.grad is not None)
            )
            if not np.isfinite(gradient) or gradient <= 0:
                raise ValueError("GRADIENT_FLOW_FAILURE")
            max_gradient = max(max_gradient, gradient)
            optimizer.step()
            losses.append(float(loss.detach()))
        history.append({"epoch": epoch + 1, "training_loss": sum(losses) / len(losses)})
    return model, history, max_gradient


def bootstrap(truth, first, second, seed, replicates=500):
    labels = np.array([bool(x) for x in truth])
    a = np.array([bool(x) for x in first])
    b = np.array([bool(x) for x in second])
    rng = np.random.default_rng(seed)

    def f1(target, pred):
        tp = np.sum(target & pred)
        fp = np.sum(~target & pred)
        fn = np.sum(target & ~pred)
        return float(2 * tp / (2 * tp + fp + fn)) if 2 * tp + fp + fn else 0.0

    differences = []
    for _ in range(replicates):
        indices = rng.integers(0, len(labels), len(labels))
        differences.append(f1(labels[indices], b[indices]) - f1(labels[indices], a[indices]))
    return {
        "delta_pair_minus_single": f1(labels, b) - f1(labels, a),
        "percentile_95": np.quantile(differences, [0.025, 0.975]).tolist(),
        "replicates": replicates,
        "seed": seed,
        "unit": "clip presence F1",
        "method": "paired sample bootstrap; no shopper/store grouping available",
    }


def run(args):
    begin = time.perf_counter()
    cpu = time.process_time()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    config_sha = sha(args.config)
    out = args.out.resolve()
    if out.exists():
        raise ValueError("NEW_EXPERIMENT_RUN_REQUIRED")
    out.mkdir(parents=True)
    args._owns_output = True
    scratch = out / "scratch"
    scratch.mkdir()
    config_copy = out / "frozen-config.json"
    config_copy.write_bytes(args.config.read_bytes())
    gate = ROOT / "reports/generated/ra-02-retailaction/GATE_G1.json"
    if not gate.exists() or json.loads(gate.read_text())["status"] != "PASS_WITH_WARNINGS":
        raise ValueError("G1_GATE_CLOSED")
    torch.set_num_threads(config["resources"]["torch_threads"])
    torch.use_deterministic_algorithms(True)
    source = RetailActionSource(
        args.data_root,
        args.index,
        RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        RA1 / "EVIDENCE/sample_index.jsonl",
    )
    original, selected, validation, strata = cohort(
        RA1 / "EVIDENCE/sample_index.jsonl", config["selection"]["max_train_per_stratum"]
    )
    selection = {
        "protocol_config_sha256": config_sha,
        "dataset_revision": config["revision"],
        "train_sample_ids": [r["sample_id"] for r in selected],
        "validation_sample_ids": [r["sample_id"] for r in validation],
        "test_sample_ids": [],
        "training_strata_available": {k: len(v) for k, v in strata.items()},
        "training_strata_selected": {
            k: min(len(v), config["selection"]["max_train_per_stratum"]) for k, v in strata.items()
        },
        "train_action_support_full": dict(
            collections.Counter(e["label"] for r in original for e in r["labels"])
        ),
        "train_action_support_selected": dict(
            collections.Counter(e["label"] for r in selected for e in r["labels"])
        ),
        "validation_action_support": dict(
            collections.Counter(e["label"] for r in validation for e in r["labels"])
        ),
        "validation_selection": "ALL_ORIGINAL_VALIDATION; NO_RESAMPLING",
        "frozen_before_feature_extraction_and_training": True,
    }
    write(out / "selection.json", selection)
    train_features = []
    validation_features = []
    metadata = []
    annotations = []
    lineage = {}
    valid_summaries = []
    preprocessing = fingerprint(config["encoder"])
    deadline = begin + config["resources"]["wall_budget_seconds"]
    for split, rows, features in (
        ("train", selected, train_features),
        ("validation", validation, validation_features),
    ):
        for position, row in enumerate(rows):
            write(
                out / "active-sample.json",
                {
                    "split": split,
                    "sample_id": row["sample_id"],
                    "position": position,
                    "declared_count": len(rows),
                    "processed_in_split": [
                        item["sample_id"] for item in metadata if item["split"] == split
                    ],
                    "failure_policy": "write unavailable coverage and abort, never omit failed samples from metrics",
                },
            )
            if (
                time.perf_counter() > deadline
                or peak_memory() > config["resources"]["max_parent_ram_bytes"]
            ):
                raise ValueError("RESOURCE_BUDGET_EXCEEDED")
            sample_id = row["sample_id"]
            inspection = source.inspect_sample(split, sample_id)
            raw = source.read_metadata(split, sample_id)
            rawdata = json.loads(raw)
            if rawdata["content"]["labels"]["action"] != row["labels"]:
                raise ValueError("INDEX_ANNOTATION_MISMATCH")
            pair = source.read_pair(split, sample_id)
            feature = []
            mapping = {}
            for rank in ("rank0", "rank1"):
                item, indices, count = decode_features(pair[rank], scratch)
                if count != inspection["views"][rank]["frames"]:
                    raise ValueError("FULL_DECODE_COUNT_MISMATCH")
                feature.append(item)
                mapping[rank] = {
                    "encoded_indices": indices,
                    "decoded_frames": count,
                    "video_sha256": inspection["views"][rank]["video_sha256"],
                    "frame_timestamps_status": inspection["views"][rank]["frame_timestamps_status"],
                }
            features.append(np.stack(feature))
            metadata.append(
                {
                    "split": split,
                    "sample_id": sample_id,
                    "metadata_sha256": inspection["metadata_sha256"],
                    "archive_sha256": inspection["archive_sha256"],
                    "mapping": mapping,
                }
            )
            if split == "validation":
                ref = {
                    "metadata_sha256": inspection["metadata_sha256"],
                    "archive_sha256": inspection["archive_sha256"],
                    "member_path": inspection["metadata_path"],
                }
                lineage[sample_id] = ref
                annotations.extend(
                    annotation_events(
                        raw,
                        {
                            "dataset": {
                                "id": "RetailAction",
                                "revision": config["revision"],
                                "split": split,
                            },
                            "sample_id": sample_id,
                        },
                        ref,
                    )
                )
                valid_summaries.append(
                    {
                        "sample_id": sample_id,
                        "split": split,
                        "classes": sorted({e["label"] for e in row["labels"]}),
                        "event_count": len(row["labels"]),
                        "views": {
                            rank: {
                                "frames": v["frames"],
                                "timestamp_status": v["frame_timestamps_status"],
                                "pose_status": v["poses_status"],
                            }
                            for rank, v in inspection["views"].items()
                        },
                    }
                )
            if position % 64 == 0:
                print(
                    json.dumps(
                        {
                            "phase": "features",
                            "split": split,
                            "done": position + 1,
                            "total": len(rows),
                            "elapsed_s": time.perf_counter() - begin,
                        }
                    ),
                    flush=True,
                )
    train_features = np.stack(train_features)
    validation_features = np.stack(validation_features)
    np.savez_compressed(out / "features.npz", train=train_features, validation=validation_features)
    if (out / "features.npz").stat().st_size > config["resources"]["max_cache_bytes"]:
        raise ValueError("CACHE_BUDGET_EXCEEDED")
    write(
        out / "feature_manifest.json",
        {
            "asset_class": "real",
            "dataset_revision": config["revision"],
            "preprocessing_sha256": preprocessing,
            "file": "features.npz",
            "sha256": sha(out / "features.npz"),
            "bytes": (out / "features.npz").stat().st_size,
            "samples": metadata,
            "test_features": False,
            "external_encoder_weights": None,
            "cache_contains": "image-derived features and mapping; no retained videos",
        },
    )
    write(out / "validation_samples.json", {"samples": valid_summaries})
    labels = [r["labels"] for r in selected]
    weights, counts = class_weights(labels)
    scope = {"id": "RetailAction", "revision": config["revision"], "split": "validation"}
    ids = [r["sample_id"] for r in validation]
    coverage = {sid: "PROCESSED" for sid in ids}
    publish_bundle(
        out / "engine",
        "annotations-validation",
        annotations,
        dataset=scope,
        sample_ids=ids,
        source_type="ANNOTATION",
        coverage=coverage,
        annotation_lineage=lineage,
    )
    smoke_ids = {
        r["sample_id"]
        for rows in strata.values()
        for r in rows[: config["selection"]["smoke_per_stratum"]]
    }
    smoke_indices = [i for i, r in enumerate(selected) if r["sample_id"] in smoke_ids]
    smoke_config = {**config["head"], "epochs": config["head"]["smoke_epochs"]}
    smoke_features = fuse_features(train_features[smoke_indices], "rank0")
    smoke_labels = [labels[i] for i in smoke_indices]
    smoke_weights, _ = class_weights(smoke_labels)
    smoke, history, gradient = train_head(
        smoke_features, smoke_labels, "rank0", smoke_config, smoke_weights
    )
    smoke_path = out / "smoke-head.pt"
    smoke_hash = save_checkpoint(smoke_path, smoke, smoke_config, "rank0")
    replay, _ = load_checkpoint(smoke_path, smoke_hash)
    assert np.array_equal(
        predict_arrays(smoke, smoke_features)["logits"],
        predict_arrays(replay, smoke_features)["logits"],
    )
    write(
        out / "TRAINING_SMOKE.json",
        {
            "status": "PASS",
            "kind": "TRAINING_SMOKE_NOT_SCIENTIFIC_VALIDATION",
            "samples": len(smoke_indices),
            "sample_ids": [selected[i]["sample_id"] for i in smoke_indices],
            "history": history,
            "gradient_l1_max": gradient,
            "checkpoint_sha256": smoke_hash,
            "save_load_logits_identical": True,
            "peak_parent_ram_bytes": peak_memory(),
        },
    )
    print(
        json.dumps({"phase": "training_smoke", "status": "PASS", "samples": len(smoke_indices)}),
        flush=True,
    )
    train_truth = {row["sample_id"]: [e["label"] for e in row["labels"]] for row in original}
    val_truth = {row["sample_id"]: [e["label"] for e in row["labels"]] for row in validation}
    results = {
        "protocol": config["protocol"],
        "official_benchmark": False,
        "B0": evaluate_b0(
            train_truth, val_truth, scope, training_scope={**scope, "split": "train"}
        ),
        "models": {},
    }
    checkpoint_results = {}
    proposal_presence = {}
    for view in config["head"]["views"]:
        if time.perf_counter() > deadline:
            raise ValueError("TRAINING_WALL_BUDGET_EXCEEDED")
        fused = fuse_features(train_features, view)
        model, history, gradient = train_head(fused, labels, view, config["head"], weights)
        checkpoint = out / (view + "-head.pt")
        checkpoint_hash = save_checkpoint(checkpoint, model, config["head"], view)
        model, _ = load_checkpoint(checkpoint, checkpoint_hash)
        t0 = time.perf_counter()
        arrays = predict_arrays(model, fuse_features(validation_features, view))
        inference_s = time.perf_counter() - t0
        model_ref = {
            "revision": "ra02-rgb-grid-mlp-1.0.0-" + view,
            "checkpoint_sha256": checkpoint_hash,
            "preprocess_sha256": preprocessing,
            "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
        }
        records, scores = prediction_records(
            arrays, ids, view, model_ref, config["head"]["event_confidence_threshold"]
        )
        for record in records:
            validate_event(record)
        bundle = publish_bundle(
            out / "engine",
            view + "-validation",
            records,
            dataset=scope,
            sample_ids=ids,
            source_type="PREDICTION",
            coverage=coverage,
            model=model_ref,
        )
        result = evaluate_events(
            records,
            annotations,
            scope,
            sample_ids=ids,
            tiou_threshold=config["evaluation"]["temporal_iou"],
            point_threshold=None,
        )
        result["clip_scores"] = evaluate_clip_scores(
            scores,
            val_truth,
            threshold=config["evaluation"]["class_presence_threshold"],
            scope=scope,
        )
        assert result["presence"] == result["clip_scores"]["presence"], (
            "EXPORT_VS_CLIP_SCORE_PRESENCE_MISMATCH"
        )
        result["runtime"] = {
            "head_inference_wall_s": inference_s,
            "samples": len(ids),
            "head_samples_per_s": len(ids) / inference_s,
            "includes_encoder_or_decode": False,
            "peak_parent_ram_bytes": peak_memory(),
            "peak_gpu_vram_bytes": None,
            "device": "cpu",
        }
        results["models"][view] = result
        checkpoint_results[view] = {
            "model": model_ref,
            "training_history": history,
            "gradient_l1_max": gradient,
            "checkpoint": checkpoint.name,
            "training_samples": len(selected),
            "validation_samples": len(validation),
            "parameters": sum(p.numel() for p in model.parameters()),
            "bundle_manifest_sha256": bundle.manifest_sha256
            if hasattr(bundle, "manifest_sha256")
            else sha(out / "engine" / (view + "-validation") / "manifest.json"),
            "final_training_loss": history[-1]["training_loss"],
        }
        predicted = {sid: set() for sid in ids}
        for event in records:
            predicted[event["sample_id"]].add(event["action_class"])
        proposal_presence[view] = [predicted[sid] for sid in ids]
        print(
            json.dumps(
                {
                    "phase": "validation",
                    "view": view,
                    "events": len(records),
                    "train_samples": len(selected),
                    "elapsed_s": time.perf_counter() - begin,
                }
            ),
            flush=True,
        )
    results["paired_comparison"] = {
        view: bootstrap(
            list(val_truth.values()),
            proposal_presence[view],
            proposal_presence["masked_mean_pair"],
            config["head"]["seed"],
        )
        for view in ("rank0", "rank1")
    }
    write(out / "EVALUATION_RESULTS.json", results)
    write(
        out / "TRAINING_RESULTS.json",
        {
            "status": "PASS_LIMITED_BASELINE",
            "architecture": "fixed RGB-grid/motion encoder + learned 5-query MLP head; NOT_X3D",
            "config_sha256": config_sha,
            "seed": config["head"]["seed"],
            "epochs": config["head"]["epochs"],
            "selection_sha256": sha(out / "selection.json"),
            "class_weights": weights.tolist(),
            "training_query_class_support": dict(zip(("take", "put", "touch", "null"), counts)),
            "models": checkpoint_results,
            "test_used": False,
            "wall_s": time.perf_counter() - begin,
            "parent_cpu_s": time.process_time() - cpu,
            "peak_parent_ram_bytes": peak_memory(),
            "peak_gpu_vram_bytes": None,
            "external_weights": None,
            "limitations": [
                "small class-stratified training cohort",
                "5 touch validation events",
                "no physical time or official benchmark claim",
                "no shopper/store grouping identifiers",
                "no model calibration",
            ],
        },
    )
    write(
        out / "PREDICTION_MANIFEST.json",
        {
            "asset_class": "real",
            "source_type": "PREDICTION",
            "dataset": scope,
            "test_used": False,
            "models": {view: entry["model"] for view, entry in checkpoint_results.items()},
            "input_regime": "RGB only; no pose/face/GT as inference input",
            "sample_ids": ids,
            "lineage": "feature_manifest.json",
            "annotation_bundle": "engine/annotations-validation/manifest.json",
        },
    )
    print(
        json.dumps(
            {
                "status": "PASS_LIMITED_BASELINE",
                "samples_train": len(selected),
                "samples_validation": len(validation),
                "elapsed_s": time.perf_counter() - begin,
                "peak_ram": peak_memory(),
            }
        ),
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--config", type=Path, default=ROOT / "configs/retailaction/ra02-cpu-baseline-1.0.0.json"
    )
    parser.add_argument("--data-root", type=Path, default=Path("D:/RetailAction"))
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    arguments = parser.parse_args()
    try:
        run(arguments)
    except Exception as error:
        # No partial-cohort metric may masquerade as an evaluated full scope.
        target = arguments.out.resolve()
        if (
            getattr(arguments, "_owns_output", False)
            and target.is_dir()
            and (target / "selection.json").exists()
        ):
            selection = json.loads((target / "selection.json").read_text(encoding="utf-8"))
            active = (
                json.loads((target / "active-sample.json").read_text(encoding="utf-8"))
                if (target / "active-sample.json").exists()
                else None
            )
            coverage = {
                split: {sid: "NOT_EVALUATED" for sid in selection[split + "_sample_ids"]}
                for split in ("train", "validation")
            }
            if active:
                for sid in active["processed_in_split"]:
                    coverage[active["split"]][sid] = "PROCESSED"
                coverage[active["split"]][active["sample_id"]] = "UNAVAILABLE"
            write(
                target / "RUN_FAILURE.json",
                {
                    "status": "BLOCKED",
                    "error_type": type(error).__name__,
                    "reason": str(error),
                    "metrics_status": "NOT_EVALUATED_FOR_COMPLETE_SCOPE",
                    "coverage": coverage,
                    "partial_artifacts_must_not_be_selected": True,
                    "active_sample": active,
                },
            )
        raise
