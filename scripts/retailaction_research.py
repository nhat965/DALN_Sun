"""Frozen, bounded RA-03 experiments; never consumes the test split."""

import argparse
import importlib.util
import json
import sys
import time
from pathlib import Path

STAGE = Path(__file__).resolve().parents[1]
ROOT = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(STAGE), str(ROOT)]
import numpy as np
import torch
from packages.retailaction_evaluation import evaluate_clip_scores, evaluate_events
from packages.retailaction_events import annotation_events, load_bundle, publish_bundle
from packages.retailaction_model import (
    class_weights,
    predict_arrays,
    prediction_records,
)
from packages.retailaction_research_model import (
    clip_alpha,
    inputs,
    load,
    make_head,
    research_loss,
    save,
)
from packages.retailaction_source import RetailActionSource

spec = importlib.util.spec_from_file_location(
    "ra02_runner", ROOT / "scripts/run_retailaction_baseline.py"
)
BASE = importlib.util.module_from_spec(spec)
spec.loader.exec_module(BASE)
RA1 = ROOT / "reports/generated/ra-01-retailaction"
RA2 = ROOT / "reports/generated/ra-02-retailaction/cpu-baseline-v1"
DEFAULT = STAGE / "reports/generated/ra-03-retailaction"
REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
CACHE = "features-v2"
REGISTRY_SHA = "f5af452068648fa6a72508c318024b05ba4f50a237d2c6980d3bf8fb6cc736d2"


def verify_frozen(report, review_sha):
    if BASE.sha(report / "EXPERIMENT_REGISTRY.json") != REGISTRY_SHA:
        raise ValueError("FROZEN_REGISTRY_DRIFT")
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    for name, digest in registry["fit_manifest_hashes"].items():
        if BASE.sha(report / f"TRAINING_DATA_MANIFESTS/{name}.json") != digest:
            raise ValueError("FROZEN_MANIFEST_DRIFT")
    control = set(read(report / "TRAINING_DATA_MANIFESTS/CONTROL_FIT256.json")["sample_ids"])
    if not control <= set(read(report / "TRAINING_DATA_MANIFESTS/S1.json")["sample_ids"]):
        raise ValueError("CONTROL_NOT_S1_SUBSET")
    if not review_sha or BASE.sha(report / "SOURCE_REVIEW.json") != review_sha:
        raise ValueError("SOURCE_REVIEW_DIGEST_REQUIRED")
    review = read(report / "SOURCE_REVIEW.json")
    for relative, digest in review["source_hashes"].items():
        if BASE.sha(STAGE / relative) != digest:
            raise ValueError("REVIEWED_SOURCE_DRIFT")
    return registry


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def rows():
    result = {}
    with (RA1 / "EVIDENCE/sample_index.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] in ("train", "validation"):
                result[(row["split"], row["sample_id"])] = row
    return result


def freeze(report):
    report = Path(report)
    matrix = []
    for candidate, cohort in [("CONTROL", "CONTROL_FIT256"), ("A", "S1"), ("B", "S1"), ("C", "S1")]:
        for seed in [1702, 1703, 1704]:
            matrix.append(
                {"candidate": candidate, "cohort": cohort, "seed": seed, "view": "masked_mean_pair"}
            )
    config = {
        "asset_class": "synthetic",
        "version": "ra03-experiment-registry-1.0",
        "dataset_revision": REVISION,
        "registered_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "baseline_commit": "f709b276483b6fdc463f1fd02dbd4fe3f8ebc6b8",
        "fit_manifest_hashes": {
            name: BASE.sha(report / "TRAINING_DATA_MANIFESTS" / f"{name}.json")
            for name in ["CONTROL_FIT256", "S1", "S2", "S3", "S4", "DEV_MODEL_SELECTION1024"]
        },
        "test_policy": "CLOSED_NO_SELECTION_DECODE_INFERENCE_METRICS_OR_TUNING",
        "validation": "all original1277, natural distribution; repeated use is DEVELOPMENT_VALIDATION, not unbiased final performance",
        "development": "train-only1024 reserved by hash before feature extraction; never fitted",
        "candidates": {
            "CONTROL": "RA02 architecture/loss on controlled fitting256",
            "A": "RA02 architecture/loss with fitting1024; same encoder/lr/epochs/threshold/fusion",
            "B": "A plus train-derived alpha focal clip auxiliary, gamma2 weight1; no inference label input",
            "C": "ordered8-frame TCN32x2+MLP64, same set loss, no pretrained weights",
            "D": "X3D exact pretrained weight terms NOT_VERIFIED; NOT_RUN",
            "E": "pose ordering unresolved; NOT_RUN",
        },
        "training": {
            "optimizer": "Adam",
            "learning_rate": 0.003,
            "batch_size": 32,
            "epochs": 30,
            "queries": 5,
            "seed_policy": [1702, 1703, 1704],
            "checkpoint": "final epoch only; no validation early stopping",
            "threshold": 0.30,
            "tiou": 0.50,
            "torch_threads": 2,
            "device": "cpu",
        },
        "matrix": matrix,
        "phase2_ablation": {
            "selection": "highest mean train-dev macro-F1 across three seeds, then mean balanced presence accuracy, then temporal F1; select among A/B/C without validation metrics",
            "views": ["rank0", "rank1", "paired_concat"],
            "seeds": [1702, 1703, 1704],
            "scope": "S1; compare to selected candidate masked_mean_pair; concatenation parameter capacity differs and is reported",
            "learned_gating": "not scheduled; bounded simple fusion first",
        },
        "budgets": {
            "feature_wall_seconds": 1200,
            "per_run_wall_seconds": 600,
            "total_training_wall_seconds": 2700,
            "max_parent_ram_bytes": 2147483648,
            "feature_cache_max_bytes": 268435456,
            "full_train_training": False,
        },
        "promotion": "No automatic production promotion. Best observed development candidate can remain unqualified; report all runs/negative results.",
        "external_weights": False,
        "source_hashes": {
            str(path.relative_to(STAGE)).replace("\\", "/"): BASE.sha(path)
            for path in [Path(__file__), STAGE / "packages/retailaction_research_model/__init__.py"]
        },
    }
    write(report / "EXPERIMENT_REGISTRY.json", config)
    print(
        json.dumps(
            {
                "registry_sha256": BASE.sha(report / "EXPERIMENT_REGISTRY.json"),
                "runs_phase1": len(matrix),
                "phase2": 9,
            }
        ),
        flush=True,
    )


def cache(report, index):
    begin = time.perf_counter()
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    target = report / CACHE
    target.mkdir()
    scratch = target / "scratch"
    scratch.mkdir()
    source = RetailActionSource(
        Path("D:/RetailAction"),
        index,
        RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        RA1 / "EVIDENCE/sample_index.jsonl",
    )
    oldmanifest = read(RA2 / "feature_manifest.json")
    assert BASE.sha(RA2 / "features.npz") == oldmanifest["sha256"]
    old = np.load(RA2 / "features.npz", allow_pickle=False)
    old_arrays = {split: old[split] for split in ("train", "validation")}
    prior = {}
    counters = {"train": 0, "validation": 0}
    for row in oldmanifest["samples"]:
        split = row["split"]
        prior[(split, row["sample_id"])] = (old_arrays[split][counters[split]], row)
        counters[split] += 1
    ids = sorted(
        set(read(report / "TRAINING_DATA_MANIFESTS/S1.json")["sample_ids"])
        | set(read(report / "TRAINING_DATA_MANIFESTS/DEV_MODEL_SELECTION1024.json")["sample_ids"])
    )
    keys = [("train", sid) for sid in ids] + [
        ("validation", sid) for sid in read(RA2 / "selection.json")["validation_sample_ids"]
    ]
    arrays = []
    provenance = []
    for n, (split, sid) in enumerate(keys):
        if (
            time.perf_counter() - begin > registry["budgets"]["feature_wall_seconds"]
            or BASE.peak_memory() > registry["budgets"]["max_parent_ram_bytes"]
        ):
            raise RuntimeError("FEATURE_RESOURCE_BUDGET_EXCEEDED")
        inspection = source.inspect_sample(split, sid)
        if (split, sid) in prior:
            values, info = prior[(split, sid)]
            assert info["metadata_sha256"] == inspection["metadata_sha256"]
            for rank in ["rank0", "rank1"]:
                assert (
                    info["mapping"][rank]["video_sha256"]
                    == inspection["views"][rank]["video_sha256"]
                )
            info = {**info, "feature_origin": "RA02_HASH_VERIFIED_REUSE"}
        else:
            pair = source.read_pair(split, sid)
            values = []
            mapping = {}
            for rank in ["rank0", "rank1"]:
                feature, indices, count = BASE.decode_features(pair[rank], scratch)
                assert count == inspection["views"][rank]["frames"], "FULL_DECODE_COUNT_MISMATCH"
                values.append(feature)
                mapping[rank] = {
                    "encoded_indices": indices,
                    "decoded_frames": count,
                    "video_sha256": inspection["views"][rank]["video_sha256"],
                    "frame_timestamps_status": inspection["views"][rank]["frame_timestamps_status"],
                }
            values = np.stack(values)
            info = {
                "split": split,
                "sample_id": sid,
                "metadata_sha256": inspection["metadata_sha256"],
                "archive_sha256": inspection["archive_sha256"],
                "mapping": mapping,
                "feature_origin": "ACTUAL_RGB_DECODE_RA02_PREPROCESS",
            }
        arrays.append(values)
        provenance.append(info)
        if n % 100 == 0:
            print(
                json.dumps(
                    {
                        "phase": "features",
                        "processed": n + 1,
                        "total": len(keys),
                        "elapsed_s": time.perf_counter() - begin,
                    }
                ),
                flush=True,
            )
    np.savez_compressed(target / "features.npz", features=np.stack(arrays).astype(np.float32))
    assert (target / "features.npz").stat().st_size <= registry["budgets"][
        "feature_cache_max_bytes"
    ]
    write(
        target / "manifest.json",
        {
            "asset_class": "real",
            "dataset_revision": REVISION,
            "registry_sha256": BASE.sha(report / "EXPERIMENT_REGISTRY.json"),
            "encoder_revision": "RA02_FIXED_RGB_GRID_MOTION_V1",
            "encoder_weight_sha256": None,
            "preprocess_sha256": oldmanifest["preprocessing_sha256"],
            "feature_sha256": BASE.sha(target / "features.npz"),
            "keys": [list(key) for key in keys],
            "samples": provenance,
            "test_selected": False,
            "wall_s": time.perf_counter() - begin,
            "peak_parent_ram_bytes": BASE.peak_memory(),
            "cache_contents": "RGB-derived features and mappings only; no annotations or retained raw videos",
        },
    )
    print(
        json.dumps(
            {
                "phase": "features",
                "status": "PASS",
                "keys": len(keys),
                "elapsed_s": time.perf_counter() - begin,
            }
        ),
        flush=True,
    )


def scope_data(report, cohort):
    manifest = read(report / CACHE / "manifest.json")
    assert BASE.sha(report / CACHE / "features.npz") == manifest["feature_sha256"]
    features = np.load(report / CACHE / "features.npz", allow_pickle=False)["features"]
    lookup = {tuple(key): i for i, key in enumerate(manifest["keys"])}
    fitting = read(report / f"TRAINING_DATA_MANIFESTS/{cohort}.json")["sample_ids"]
    development = read(report / "TRAINING_DATA_MANIFESTS/DEV_MODEL_SELECTION1024.json")[
        "sample_ids"
    ]
    validation = read(RA2 / "selection.json")["validation_sample_ids"]
    assert not set(fitting) & set(development)
    return manifest, {
        "fit": (fitting, features[[lookup[("train", sid)] for sid in fitting]]),
        "development": (development, features[[lookup[("train", sid)] for sid in development]]),
        "validation": (validation, features[[lookup[("validation", sid)] for sid in validation]]),
    }


def train(report, specification, smoke=False):
    begin = time.perf_counter()
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    settings = registry["training"]
    candidate, view, seed, cohort = [
        specification[key] for key in ["candidate", "view", "seed", "cohort"]
    ]
    name = (
        "smoke-" if smoke else ""
    ) + f"{candidate.lower()}-{cohort.lower()}-s{seed}-{view.replace('_', '-')}"
    target = report / ("TRAINING_RESULTS" if not smoke else "EVIDENCE") / name
    target.mkdir(parents=True, exist_ok=False)
    torch.set_num_threads(settings["torch_threads"])
    torch.use_deterministic_algorithms(True)
    torch.manual_seed(seed)
    manifest, data = scope_data(report, cohort)
    source_rows = rows()
    fit_ids, features = data["fit"]
    if smoke:
        # First two per train-only stratum, then fill to at most8; does not use validation.
        selected = []
        for label in ["touch", "put", "take", "none"]:
            matches = [
                i
                for i, sid in enumerate(fit_ids)
                if (
                    not source_rows[("train", sid)]["labels"]
                    if label == "none"
                    else any(e["label"] == label for e in source_rows[("train", sid)]["labels"])
                )
            ]
            selected += [i for i in matches if i not in selected][:2]
        selected = selected[:8]
        fit_ids = [fit_ids[i] for i in selected]
        features = features[selected]
    labels = [source_rows[("train", sid)]["labels"] for sid in fit_ids]
    weights, counts = class_weights(labels)
    alpha = clip_alpha(labels)
    fused = inputs(features, view)
    model = make_head(candidate, view)
    optimizer = torch.optim.Adam(model.parameters(), lr=settings["learning_rate"])
    rng = np.random.default_rng(seed)
    history = []
    maximum_gradient = 0
    for epoch in range(2 if smoke else settings["epochs"]):
        losses = []
        order = rng.permutation(len(fused))
        for offset in range(0, len(order), settings["batch_size"]):
            if (
                time.perf_counter() - begin > registry["budgets"]["per_run_wall_seconds"]
                or BASE.peak_memory() > registry["budgets"]["max_parent_ram_bytes"]
            ):
                raise RuntimeError("TRAINING_RESOURCE_BUDGET_EXCEEDED")
            batch = order[offset : offset + settings["batch_size"]]
            optimizer.zero_grad(set_to_none=True)
            loss = research_loss(
                model(torch.from_numpy(fused[batch])),
                [labels[int(i)] for i in batch],
                view,
                weights,
                candidate,
                alpha,
            )
            loss.backward()
            gradient = sum(
                float(p.grad.abs().sum()) for p in model.parameters() if p.grad is not None
            )
            assert np.isfinite(gradient) and gradient > 0 and torch.isfinite(loss)
            maximum_gradient = max(maximum_gradient, gradient)
            optimizer.step()
            losses.append(float(loss.detach()))
        history.append({"epoch": epoch + 1, "training_loss": float(np.mean(losses))})
    lineage = {
        "registry_sha256": BASE.sha(report / "EXPERIMENT_REGISTRY.json"),
        "feature_manifest_sha256": BASE.sha(report / CACHE / "manifest.json"),
        "train_manifest_sha256": BASE.sha(report / f"TRAINING_DATA_MANIFESTS/{cohort}.json"),
        "preprocess_sha256": manifest["preprocess_sha256"],
    }
    checkpoint = target / "head.pt"
    checkpoint_sha = save(checkpoint, model, candidate, view, seed, lineage)
    before = predict_arrays(model, fused[:8])
    model, _ = load(checkpoint, checkpoint_sha)
    assert all(
        np.array_equal(value, predict_arrays(model, fused[:8])[key])
        for key, value in before.items()
    )
    result = {
        "asset_class": "real",
        "status": "PASS",
        "candidate": candidate,
        "cohort": cohort,
        "seed": seed,
        "view": view,
        "train_samples": len(fit_ids),
        "parameters": sum(p.numel() for p in model.parameters()),
        "query_class_support": dict(zip(["take", "put", "touch", "null"], counts)),
        "class_weights": weights.tolist(),
        "clip_focal_alpha": alpha.tolist() if candidate == "B" else None,
        "checkpoint_sha256": checkpoint_sha,
        "lineage": lineage,
        "training_history": history,
        "gradient_l1_max": maximum_gradient,
        "save_load_exact": True,
        "wall_s": time.perf_counter() - begin,
        "peak_parent_ram_bytes": BASE.peak_memory(),
        "peak_gpu_vram_bytes": None,
        "device": "cpu",
        "test_used": False,
        "inference_modalities": ["RGB_ONLY"],
        "evaluations": {},
    }
    if not smoke:
        annotation_source = RetailActionSource(
            Path("D:/RetailAction"),
            ROOT / "reports/generated/ra-02-retailaction/data/retailaction.sqlite3",
            RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
            RA1 / "EVIDENCE/sample_index.jsonl",
        )
        original_annotations = load_bundle(
            RA2 / "engine",
            "annotations-validation",
            source_type="ANNOTATION",
            expected_manifest_sha256=BASE.sha(RA2 / "engine/annotations-validation/manifest.json"),
        ).records
        for scope_name in ["development", "validation"]:
            ids, pair = data[scope_name]
            split = "train" if scope_name == "development" else "validation"
            model_ref = {
                "revision": "ra03-" + name,
                "checkpoint_sha256": checkpoint_sha,
                "preprocess_sha256": manifest["preprocess_sha256"],
                "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
            }
            t0 = time.perf_counter()
            arrays = predict_arrays(model, inputs(pair, view))
            inference_time = time.perf_counter() - t0
            records, scores = prediction_records(
                arrays,
                ids,
                "masked_mean_pair" if view == "paired_concat" else view,
                model_ref,
                settings["threshold"],
            )
            scope = {"id": "RetailAction", "revision": REVISION, "split": split}
            truth = {
                sid: [event["label"] for event in source_rows[(split, sid)]["labels"]]
                for sid in ids
            }
            annotations = list(original_annotations) if split == "validation" else []
            if split == "train":
                for sid in ids:
                    inspection = annotation_source.inspect_sample(split, sid)
                    reference = {
                        "metadata_sha256": inspection["metadata_sha256"],
                        "archive_sha256": inspection["archive_sha256"],
                        "member_path": inspection["metadata_path"],
                    }
                    annotations += annotation_events(
                        annotation_source.read_metadata(split, sid),
                        {"dataset": scope, "sample_id": sid},
                        reference,
                    )
            for record in records:
                record["dataset"]["split"] = split
            publish_bundle(
                target / "engine",
                scope_name,
                records,
                dataset=scope,
                sample_ids=ids,
                source_type="PREDICTION",
                coverage={sid: "PROCESSED" for sid in ids},
                model=model_ref,
            )
            evaluation = evaluate_events(
                records,
                annotations,
                scope,
                sample_ids=ids,
                tiou_threshold=settings["tiou"],
                point_threshold=None,
            )
            evaluation["clip_scores"] = evaluate_clip_scores(
                scores, truth, threshold=settings["threshold"], scope=scope
            )
            evaluation["runtime"] = {
                "head_inference_wall_s": inference_time,
                "includes_encoder_or_decode": False,
                "samples": len(ids),
            }
            evaluation["qualification"] = (
                "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST"
                if split == "validation"
                else "TRAIN_ONLY_DEVELOPMENT_HOLDOUT"
            )
            write(target / f"{scope_name}-evaluation.json", evaluation)
            np.savez_compressed(target / f"{scope_name}-arrays.npz", **arrays)
            result["evaluations"][scope_name] = {
                "sample_count": len(ids),
                "event_count": len(records),
                "manifest_sha256": BASE.sha(target / "engine" / scope_name / "manifest.json"),
                "macro_f1": evaluation["clip_classification"]["macro"]["f1"],
                "presence_f1": evaluation["presence"]["f1"],
                "temporal_f1": evaluation["temporal"]["micro"]["f1"],
            }
    result["wall_s"] = time.perf_counter() - begin
    write(target / "result.json", result)
    print(
        json.dumps(
            {
                "phase": "smoke" if smoke else "training",
                "run": name,
                "wall_s": result["wall_s"],
                "evaluations": result["evaluations"],
            }
        ),
        flush=True,
    )
    return result


def execute(report, phase):
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    if phase == "smoke":
        for candidate in ["A", "B", "C"]:
            train(
                report,
                {"candidate": candidate, "cohort": "S1", "seed": 1702, "view": "masked_mean_pair"},
                smoke=True,
            )
        return
    if phase == "main":
        plans = registry["matrix"]
    else:
        summaries = {}
        tie_keys = {}
        for candidate in ["A", "B", "C"]:
            values = [
                read(path)
                for path in (report / "TRAINING_RESULTS").glob(
                    f"{candidate.lower()}-s1-*/result.json"
                )
            ]
            assert len(values) == 3
            summaries[candidate] = float(
                np.mean([value["evaluations"]["development"]["macro_f1"] for value in values])
            )
            evaluations = [
                read(path.parent / "development-evaluation.json")
                for path in (report / "TRAINING_RESULTS").glob(
                    f"{candidate.lower()}-s1-*/result.json"
                )
            ]
            balanced = []
            for value in evaluations:
                p = value["presence"]
                balanced.append(
                    (
                        p["recall"]
                        + (1024 - p["tp"] - p["fp"] - p["fn"]) / max(1, 1024 - p["tp"] - p["fn"])
                    )
                    / 2
                )
            tie_keys[candidate] = (
                summaries[candidate],
                float(np.mean(balanced)),
                float(np.mean([v["temporal"]["micro"]["f1"] for v in evaluations])),
            )
        chosen = max(sorted(summaries), key=tie_keys.get)
        write(
            report / "DEVELOPMENT_SELECTION.json",
            {
                "asset_class": "real",
                "selected": chosen,
                "selection_uses_validation": False,
                "mean_development_macro_f1": summaries,
                "development_selection_keys_macro_balanced_temporal": tie_keys,
                "promotion_status": "BEST_OBSERVED_DEVELOPMENT_CANDIDATE_NOT_PRODUCTION",
            },
        )
        plans = [
            {"candidate": chosen, "cohort": "S1", "seed": seed, "view": view}
            for view in ["rank0", "rank1", "paired_concat"]
            for seed in [1702, 1703, 1704]
        ]
    begin = time.perf_counter()
    for plan in plans:
        if time.perf_counter() - begin > registry["budgets"]["total_training_wall_seconds"]:
            raise RuntimeError("MATRIX_RESOURCE_BUDGET_EXCEEDED")
        train(report, plan)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["freeze", "cache", "smoke", "main", "ablation"])
    parser.add_argument("--review-sha")
    parser.add_argument("--report", type=Path, default=DEFAULT)
    parser.add_argument(
        "--index",
        type=Path,
        default=ROOT / "reports/generated/ra-02-retailaction/data/retailaction.sqlite3",
    )
    args = parser.parse_args()
    if args.command == "freeze":
        freeze(args.report)
    else:
        verify_frozen(args.report, args.review_sha)
        if args.command == "cache":
            cache(args.report, args.index)
        else:
            execute(args.report, args.command)
