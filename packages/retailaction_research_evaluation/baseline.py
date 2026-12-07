"""Read-only RA-02 baseline reproduction from the pinned local research artifacts."""

import argparse
import hashlib
import json
import tempfile
from datetime import UTC, datetime
from pathlib import Path

import cv2
import numpy as np
import torch
from packages.retailaction_evaluation import evaluate_b0, evaluate_clip_scores, evaluate_events
from packages.retailaction_events import load_bundle, summarize_bundle
from packages.retailaction_model import (
    fuse_features,
    load_checkpoint,
    predict_arrays,
    prediction_records,
)
from packages.retailaction_source import RetailActionSource
from scripts.run_retailaction_baseline import bootstrap, cohort, decode_features

RA01_SEAL = "bb100be011592d55938f4891ed5a575ed7e2008955b0f8ddce3f928048a5b472"
RA02_SEAL = "e0da9d72c675356fa0a1c31b73f5e7bff479317d9a8086447bf7d90618b89b58"
PROBE = ("000000", "000002", "000013", "000027", "000028", "000359", "000785")
VIEWS = ("rank0", "rank1", "masked_mean_pair")


def check(condition, detail):
    if not condition:
        raise ValueError(detail)


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def verify_seal(root, pinned, count):
    path = root / "EVIDENCE_MANIFEST.json"
    check(sha(path) == pinned, f"Changed manifest: {path}")
    entries = read(path)["entries"]
    check(
        len(entries) == count and len({row["path"] for row in entries}) == count, "Wrong seal size"
    )
    for entry in entries:
        name = entry["path"]
        item = root / name
        check(
            item.resolve().is_relative_to(root) and not item.is_symlink(),
            f"Unsafe seal path: {name}",
        )
        check(
            item.stat().st_size == entry["bytes"] and sha(item) == entry["sha256"],
            f"Changed entry: {name}",
        )
    return {"sha256": pinned, "entries_verified": count}


def validate_features(saved, train, validation, feature_rows, source):
    mappings = {}
    for split, rows in [("train", train), ("validation", validation)]:
        features = saved[split]
        metadata = [row for row in feature_rows if row["split"] == split]
        check(
            features.shape == (len(rows), 2, 1152) and np.isfinite(features).all(),
            "Invalid cached feature matrix",
        )
        check(
            [row["sample_id"] for row in rows] == [row["sample_id"] for row in metadata],
            "Cache cohort/order mismatch",
        )
        video_hashes = set()
        for original, cached in zip(rows, metadata, strict=True):
            check(
                original["metadata_sha256"] == cached["metadata_sha256"]
                and source.archives[split][2] == cached["archive_sha256"],
                "Cache lineage mismatch",
            )
            for rank in VIEWS[:2]:
                view = original["views"][rank]
                frames = view["frames"]
                check(
                    cached["mapping"][rank]["video_sha256"] == view["sha256"]
                    and cached["mapping"][rank]["decoded_frames"] == frames
                    and cached["mapping"][rank]["encoded_indices"]
                    == np.linspace(0, frames - 1, 8).round().astype(int).tolist(),
                    "Cache view/features lineage mismatch",
                )
                video_hashes.add(view["sha256"])
        mappings[split] = video_hashes
    check(
        not (mappings["train"] & mappings["validation"]), "Train/validation duplicate video bytes"
    )
    return 2 * (len(train) + len(validation))


def replay(root, data_root):
    generated = root / "reports/generated"
    prior, baseline = generated / "ra-01-retailaction", generated / "ra-02-retailaction"
    receipts = {
        key: verify_seal(path, digest, count)
        for key, path, digest, count in [
            ("RA01", prior, RA01_SEAL, 156),
            ("RA02", baseline, RA02_SEAL, 214),
        ]
    }
    run = baseline / "cpu-baseline-v1"
    archived = read(run / "EVALUATION_RESULTS.json")
    source_index = prior / "EVIDENCE/sample_index.jsonl"
    source = RetailActionSource(
        data_root,
        baseline / "data/retailaction.sqlite3",
        prior / "VERIFIED_ARCHIVE_MANIFEST.json",
        source_index,
    )
    config = read(run / "frozen-config.json")
    torch.set_num_threads(config["resources"]["torch_threads"])
    cv2.setNumThreads(1)
    original, train, validation, _ = cohort(
        source_index, config["selection"]["max_train_per_stratum"]
    )
    train_ids = [row["sample_id"] for row in train]
    ids = [row["sample_id"] for row in validation]
    selection = read(run / "selection.json")
    configs = read(run / "TRAINING_RESULTS.json")
    prediction = read(run / "PREDICTION_MANIFEST.json")
    scope = prediction["dataset"]
    feature_manifest = read(run / "feature_manifest.json")
    features_path = run / "features.npz"
    check(
        selection["train_sample_ids"] == train_ids
        and ids == prediction["sample_ids"]
        and len(train_ids) == 256
        and len(ids) == 1277
        and scope["split"] == "validation"
        and scope["revision"] == source.revision == feature_manifest["dataset_revision"],
        "Wrong frozen cohort",
    )
    check(
        not (configs["test_used"] or prediction["test_used"] or feature_manifest["test_features"]),
        "Wrong split lineage",
    )
    check(
        configs["config_sha256"] == sha(run / "frozen-config.json")
        and configs["selection_sha256"] == sha(run / "selection.json")
        and feature_manifest["sha256"] == sha(features_path),
        "Baseline input hashes differ",
    )
    check(
        all(row["split"] in {"train", "validation"} for row in feature_manifest["samples"]),
        "Unexpected cache split",
    )
    with np.load(features_path, allow_pickle=False) as saved:
        check(set(saved.files) == {"train", "validation"}, "Unexpected cache array")
        arrays = {split: saved[split] for split in saved.files}
    provenance = validate_features(arrays, train, validation, feature_manifest["samples"], source)
    by_id = {sample: offset for offset, sample in enumerate(ids)}
    with tempfile.TemporaryDirectory(prefix="ra03-baseline-qa-") as scratch:
        for id_ in PROBE:
            pair = source.read_pair("validation", id_)
            for position, rank in enumerate(VIEWS[:2]):
                fresh, _, _ = decode_features(pair[rank], Path(scratch))
                check(
                    np.array_equal(fresh, arrays["validation"][by_id[id_], position]),
                    f"Feature replay differs: {id_} {rank}",
                )

    # Inference passes only the frozen image-derived feature arrays to each CPU head.
    replayed = {}
    view_details = {}
    for view in VIEWS:
        saved_model = configs["models"][view]
        ref = prediction["models"][view]
        check(
            ref == saved_model["model"]
            and ref["preprocess_sha256"] == feature_manifest["preprocessing_sha256"],
            f"Changed model lineage: {view}",
        )
        head, _ = load_checkpoint(run / saved_model["checkpoint"], ref["checkpoint_sha256"])
        params = sum(p.numel() for p in head.parameters())
        check(params == 77170 == saved_model["parameters"], f"Changed parameter count: {view}")
        output = predict_arrays(head, fuse_features(arrays["validation"], view))
        replayed[view] = prediction_records(
            output, ids, view, ref, config["head"]["event_confidence_threshold"]
        )
        view_details[view] = {"checkpoint_sha256": ref["checkpoint_sha256"], "parameters": params}

    smoke = read(run / "TRAINING_SMOKE.json")
    smoke_head, _ = load_checkpoint(run / "smoke-head.pt", smoke["checkpoint_sha256"])
    smoke_indices = [train_ids.index(sample) for sample in smoke["sample_ids"]]
    smoke_logits = predict_arrays(
        smoke_head, fuse_features(arrays["train"][smoke_indices], "rank0")
    )["logits"]
    smoke_logits_again = predict_arrays(
        smoke_head, fuse_features(arrays["train"][smoke_indices], "rank0")
    )["logits"]
    check(
        np.isfinite(smoke_logits).all() and np.array_equal(smoke_logits, smoke_logits_again),
        "Smoke replay diverged",
    )

    annotation = load_bundle(run / "engine", "annotations-validation", source_type="ANNOTATION")
    check(annotation.manifest["sample_ids"] == ids, "Wrong annotation coverage")
    truth = {row["sample_id"]: [item["label"] for item in row["labels"]] for row in validation}
    train_truth = {row["sample_id"]: [item["label"] for item in row["labels"]] for row in original}
    b0 = evaluate_b0(train_truth, truth, scope, training_scope={**scope, "split": "train"})
    check(b0 == archived["B0"], "Reference metrics differ")
    presence = {}
    product = read(baseline / "product-v2/overview.json")
    check(
        product["analytics"]["annotation"]["metrics"] == summarize_bundle(annotation)["metrics"],
        "Annotation analytics differ",
    )
    for view, (events, scores) in replayed.items():
        manifest_hash = configs["models"][view]["bundle_manifest_sha256"]
        bundle = load_bundle(
            run / "engine",
            view + "-validation",
            source_type="PREDICTION",
            expected_manifest_sha256=manifest_hash,
        )
        check(
            bundle.manifest["sample_ids"] == ids and list(bundle.records) == events,
            f"Checkpoint replay differs: {view}",
        )
        metrics = evaluate_events(
            events,
            annotation.records,
            scope,
            sample_ids=ids,
            tiou_threshold=config["evaluation"]["temporal_iou"],
            point_threshold=None,
        )
        metrics["clip_scores"] = evaluate_clip_scores(
            scores, truth, threshold=config["evaluation"]["class_presence_threshold"], scope=scope
        )
        check(
            metrics == {k: v for k, v in archived["models"][view].items() if k != "runtime"},
            f"Metrics differ: {view}",
        )
        if view == "masked_mean_pair":
            check(
                product["analytics"]["prediction"]["metrics"]
                == summarize_bundle(bundle)["metrics"],
                "Prediction analytics differ",
            )
        by_clip = {id_: set() for id_ in ids}
        for event in events:
            by_clip[event["sample_id"]].add(event["action_class"])
        presence[view] = list(by_clip.values())
        view_details[view].update(
            {
                "predictions_exact": True,
                "count": len(events),
                "bundle_manifest_sha256": manifest_hash,
                "events_sha256": bundle.manifest["events"]["sha256"],
                "historical_metrics_exact": True,
                "presence": metrics["presence"],
                "clip_classification": metrics["clip_classification"],
                "temporal_micro": metrics["temporal"]["micro"],
                "point_error_by_view": metrics["point_error_by_view"],
            }
        )
    paired = {
        view: bootstrap(
            list(truth.values()),
            presence[view],
            presence["masked_mean_pair"],
            config["head"]["seed"],
        )
        for view in VIEWS[:2]
    }
    check(paired == archived["paired_comparison"], "Paired bootstrap differs")
    return {
        "status": "PASS",
        "asset_class": "real",
        "mode": "RESEARCH",
        "runtime_agent": "/root/front",
        "role_assignment": "prompt QA; no native specialist profile claim",
        "seals": receipts,
        "dataset": scope,
        "index_sha256": sha(baseline / "data/retailaction.sqlite3"),
        "feature_cache_sha256": feature_manifest["sha256"],
        "feature_view_mappings_verified": provenance,
        "train_samples": len(train),
        "validation_samples": len(validation),
        "test_used": False,
        "fresh_rgb_validation_feature_replay": {
            "exact": True,
            "sample_ids": PROBE,
            "views": len(PROBE) * 2,
        },
        "annotation_manifest_sha256": annotation.manifest_sha256,
        "models": view_details,
        "B0": b0,
        "paired_comparison": paired,
        "product_analytics_metrics_exact": True,
        "smoke_checkpoint_sha256": smoke["checkpoint_sha256"],
        "smoke_replay_output_repeatable": True,
        "limits": [
            "The smoke checkpoint has no archived logits to compare.",
            "No retraining or test archive access.",
            "The re-decode checks are bounded; all other clips replay from the frozen features.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canonical", type=Path, required=True)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    started = datetime.now(UTC)
    output = args.out.resolve()
    generated = args.canonical.resolve() / "reports/generated"
    histories = (
        generated / "ra-01-retailaction",
        generated / "ra-02-retailaction",
        args.data_root.resolve(),
    )
    if args.out.exists() or any(output.is_relative_to(path) for path in histories):
        parser.error("Use a fresh QA output path outside the historical evidence and dataset")
    result = replay(args.canonical.resolve(), args.data_root.resolve())
    result["started_utc"] = started.isoformat()
    result["finished_utc"] = datetime.now(UTC).isoformat()
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")
    print("RA-02 baseline reproduction PASS")


if __name__ == "__main__":
    main()
