"""Independent replay and aggregation checks for the RA-03 experiment registry."""

import argparse
import json
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean, stdev

import cv2
import numpy as np
import torch
from packages.retailaction_evaluation import evaluate_clip_scores, evaluate_events
from packages.retailaction_events import annotation_events, load_bundle
from packages.retailaction_events.contract import CLASSES
from packages.retailaction_model import predict_arrays, prediction_records
from packages.retailaction_research_model import inputs, load
from packages.retailaction_source import RetailActionSource
from scripts.run_retailaction_baseline import bootstrap, decode_features

from . import evaluate_research
from .baseline import check, read, sha

FEATURE_CACHE = "features-v2"


def _verify_cache_values(baseline, feature_manifest, positions, data, source):
    original = baseline / "cpu-baseline-v1"
    previous = read(original / "feature_manifest.json")
    check(previous["sha256"] == sha(original / "features.npz"), "Baseline feature cache changed")
    check(
        previous["preprocessing_sha256"] == feature_manifest["preprocess_sha256"],
        "Preprocessing differs",
    )
    with np.load(original / "features.npz", allow_pickle=False) as archive:
        cached = {split: archive[split] for split in ("train", "validation")}
    offsets = {"train": 0, "validation": 0}
    previous_rows = {}
    for item in previous["samples"]:
        split = item["split"]
        previous_rows[split, item["sample_id"]] = cached[split][offsets[split]]
        offsets[split] += 1
    fresh = []
    used = 0
    for item in feature_manifest["samples"]:
        key = item["split"], item["sample_id"]
        if item["feature_origin"] == "RA02_HASH_VERIFIED_REUSE":
            check(
                key in previous_rows and np.array_equal(previous_rows[key], data[positions[key]]),
                "Reused feature values differ from the original cache",
            )
            used += 1
        elif item["feature_origin"] == "ACTUAL_RGB_DECODE_RA02_PREPROCESS":
            check(
                key not in previous_rows and key[0] == "train",
                "Unexpected freshly decoded feature scope",
            )
            fresh.append(key)
        else:
            raise ValueError("Unknown feature origin")
    cv2.setNumThreads(1)
    sample = [
        fresh[index]
        for index in np.linspace(0, len(fresh) - 1, min(7, len(fresh))).round().astype(int)
    ]
    with tempfile.TemporaryDirectory(prefix="ra03-feature-qa-") as scratch:
        for split, id_ in sample:
            pair = source.read_pair(split, id_)
            for index, rank in enumerate(("rank0", "rank1")):
                replayed, _, _ = decode_features(pair[rank], Path(scratch))
                check(
                    np.array_equal(replayed, data[positions[split, id_], index]),
                    f"Fresh feature replay differs: {split}/{id_}/{rank}",
                )
    return {"exact_reused_clip_values": used, "exact_fresh_redecode_keys": sample}


def _input_lineage(report, canonical, data_root, expected_registry, review_sha):
    registry_path = report / "EXPERIMENT_REGISTRY.json"
    check(sha(registry_path) == expected_registry, "Experiment registry hash mismatch")
    registry = read(registry_path)
    for name, expected in registry["fit_manifest_hashes"].items():
        check(
            sha(report / "TRAINING_DATA_MANIFESTS" / f"{name}.json") == expected,
            f"Candidate cohort changed: {name}",
        )
    review_path = report / "SOURCE_REVIEW.json"
    check(sha(review_path) == review_sha, "Source review hash mismatch")
    review = read(review_path)
    check(
        review["parent_registry_sha256"] == expected_registry
        and review["candidate_architecture_loss_seed_cohort_threshold_unchanged"] is True,
        "Invalid source review amendment",
    )
    stage = Path(__file__).resolve().parents[2]
    for name, expected in review["source_hashes"].items():
        check(sha(stage / name) == expected, f"Frozen experiment executable source changed: {name}")
    prior = canonical / "reports/generated/ra-01-retailaction"
    baseline = canonical / "reports/generated/ra-02-retailaction"
    evidence_index = prior / "EVIDENCE/sample_index.jsonl"
    source = RetailActionSource(
        data_root,
        baseline / "data/retailaction.sqlite3",
        prior / "VERIFIED_ARCHIVE_MANIFEST.json",
        evidence_index,
    )
    feature_path = report / FEATURE_CACHE / "manifest.json"
    feature_manifest = read(feature_path)
    feature_sha = sha(feature_path.with_name("features.npz"))
    check(
        feature_manifest["dataset_revision"] == registry["dataset_revision"] == source.revision
        and feature_manifest["feature_sha256"] == feature_sha
        and feature_manifest["registry_sha256"] == expected_registry
        and feature_manifest["encoder_weight_sha256"] is None
        and not feature_manifest["test_selected"],
        "Invalid feature lineage",
    )
    with np.load(feature_path.with_name("features.npz"), allow_pickle=False) as cache:
        check(cache.files == ["features"], "Unexpected feature cache array")
        data = cache["features"]
    keys = [tuple(key) for key in feature_manifest["keys"]]
    positions = {key: offset for offset, key in enumerate(keys)}
    check(
        len(positions) == len(keys)
        and data.shape == (len(keys), 2, 1152)
        and data.dtype == np.float32
        and np.isfinite(data).all(),
        "Invalid feature matrix",
    )
    row_index = {}
    with evidence_index.open(encoding="utf-8") as stream:
        for line in stream:
            item = json.loads(line)
            key = item["split"], item["sample_id"]
            if key in positions:
                row_index[key] = item
    origins = defaultdict(int)
    hashes_by_scope = defaultdict(set)
    for key, item in zip(keys, feature_manifest["samples"], strict=True):
        split = key[0]
        check(
            split in ("train", "validation")
            and key in row_index
            and key == (item["split"], item["sample_id"]),
            "Wrong cached sample scope",
        )
        source_row = row_index[key]
        check(
            item["metadata_sha256"] == source_row["metadata_sha256"]
            and item["archive_sha256"] == source.archives[split][2],
            "Cache archive/metadata differs",
        )
        origins[item["feature_origin"]] += 1
        for rank in ("rank0", "rank1"):
            row, mapping = source_row["views"][rank], item["mapping"][rank]
            check(
                mapping["video_sha256"] == row["sha256"]
                and mapping["decoded_frames"] == row["frames"]
                and mapping["encoded_indices"]
                == np.linspace(0, row["frames"] - 1, 8).round().astype(int).tolist(),
                "Cache video lineage differs",
            )
            hashes_by_scope[split].add(row["sha256"])
    check(
        not hashes_by_scope["train"] & hashes_by_scope["validation"],
        "Train and validation have identical video payloads",
    )
    validation_bundle = load_bundle(
        baseline / "cpu-baseline-v1/engine",
        "annotations-validation",
        source_type="ANNOTATION",
        expected_manifest_sha256=read(report / "BASELINE_REPRODUCTION.json")[
            "annotation_manifest_sha256"
        ],
    )
    dev_path = report / "TRAINING_DATA_MANIFESTS/DEV_MODEL_SELECTION1024.json"
    dev = read(dev_path)["sample_ids"]
    val_ids = validation_bundle.manifest["sample_ids"]
    check(
        len(dev) == len(set(dev)) == 1024 and len(val_ids) == 1277,
        "Unexpected evaluation cohort size",
    )
    s1 = read(report / "TRAINING_DATA_MANIFESTS/S1.json")["sample_ids"]
    control = read(report / "TRAINING_DATA_MANIFESTS/CONTROL_FIT256.json")["sample_ids"]
    check(
        len(s1) == len(set(s1)) == 1024
        and len(control) == len(set(control)) == 256
        and set(control) <= set(s1)
        and not set(s1) & set(dev),
        "Fitting or development scope differs",
    )
    selection_scopes = {
        "CONTROL_FIT256": control,
        "S1": s1,
        "DEV_MODEL_SELECTION1024": dev,
        "validation": val_ids,
    }
    support = {}
    video_hashes = {}
    for name, scope_ids in selection_scopes.items():
        split = "validation" if name == "validation" else "train"
        events, clips, videos = Counter(), Counter(), set()
        for id_ in scope_ids:
            row = row_index[split, id_]
            labels = [item["label"] for item in row["labels"]]
            events.update(labels)
            clips.update(set(labels))
            clips["no_event"] += not labels
            clips["multi_event"] += len(labels) > 1
            videos.update(view["sha256"] for view in row["views"].values())
        support[name] = {
            "sample_count": len(scope_ids),
            "events": dict(events),
            "clips": dict(clips),
        }
        video_hashes[name] = videos
    check(
        not video_hashes["S1"] & video_hashes["DEV_MODEL_SELECTION1024"],
        "Fitting and development share identical clip video bytes",
    )
    check(
        set(keys)
        == ({("train", id_) for id_ in s1 + dev} | {("validation", id_) for id_ in val_ids}),
        "Feature cache scope has surplus or missing clips",
    )
    cache_check = _verify_cache_values(baseline, feature_manifest, positions, data, source)
    return (
        registry,
        feature_manifest,
        data,
        positions,
        row_index,
        source,
        validation_bundle,
        dev,
        dict(origins),
        cache_check,
        support,
    )


def _dev_truth(source, rows, dev, revision):
    annotations = []
    scope = {"id": "RetailAction", "revision": revision, "split": "train"}
    for sample in dev:
        origin = rows["train", sample]
        lineage = {
            "metadata_sha256": origin["metadata_sha256"],
            "archive_sha256": source.archives["train"][2],
            "member_path": origin["metadata_path"],
        }
        annotations.extend(
            annotation_events(
                source.read_metadata("train", sample),
                {"dataset": scope, "sample_id": sample},
                lineage,
            )
        )
    return annotations


def _labels(records, ids):
    result = {id_: set() for id_ in ids}
    for row in records:
        result[row["sample_id"]].add(row["action_class"])
    return list(result.values())


def _paired_macro_bootstrap(truth, single, paired, seed, replicates=500):
    labels, first, second = [
        np.array([[label in row for label in CLASSES] for row in cohort])
        for cohort in (truth, single, paired)
    ]
    rng = np.random.default_rng(seed)

    def macro(target, prediction):
        true_positive = np.sum(target & prediction, axis=0)
        denominator = np.sum(target, axis=0) + np.sum(prediction, axis=0)
        return float(
            np.divide(
                2 * true_positive, denominator, out=np.zeros(len(CLASSES)), where=denominator > 0
            ).mean()
        )

    differences = []
    for _ in range(replicates):
        indices = rng.integers(0, len(labels), len(labels))
        differences.append(
            macro(labels[indices], second[indices]) - macro(labels[indices], first[indices])
        )
    return {
        "delta_pair_minus_single": macro(labels, second) - macro(labels, first),
        "percentile_95": np.quantile(differences, [0.025, 0.975]).tolist(),
        "replicates": replicates,
        "seed": seed,
        "unit": "clip macro-F1",
        "method": "paired sample bootstrap; absent class F1 remains zero under RA-02",
    }


def _replay_run(
    target,
    report,
    registry_path,
    settings,
    feature_manifest,
    data,
    positions,
    source_rows,
    validation_bundle,
    dev,
    train_annotations,
):
    result = read(target / "result.json")
    settings_hash = sha(registry_path)
    candidate, view, seed, cohort = [result[key] for key in ("candidate", "view", "seed", "cohort")]
    spec = {key: result[key] for key in ("candidate", "view", "seed", "cohort")}
    plan_file = report / "TRAINING_DATA_MANIFESTS" / f"{cohort}.json"
    fit = read(plan_file)["sample_ids"]
    lineage = {
        "registry_sha256": settings_hash,
        "feature_manifest_sha256": sha(report / FEATURE_CACHE / "manifest.json"),
        "train_manifest_sha256": sha(plan_file),
        "preprocess_sha256": feature_manifest["preprocess_sha256"],
    }
    check(
        result["lineage"] == lineage
        and not (set(fit) & set(dev))
        and result["train_samples"] == len(fit)
        and len(result["training_history"]) == settings["epochs"]
        and not result["test_used"]
        and result["inference_modalities"] == ["RGB_ONLY"],
        f"Invalid run lineage: {target.name}",
    )
    model, checkpoint = load(target / "head.pt", result["checkpoint_sha256"])
    check(
        {key: checkpoint[key] for key in ("candidate", "view", "seed")}
        == {"candidate": candidate, "view": view, "seed": seed}
        and checkpoint["lineage"] == lineage
        and sum(p.numel() for p in model.parameters()) == result["parameters"],
        f"Checkpoint differs: {target.name}",
    )
    evaluation = {}
    validation_labels = None
    diagnostics = None
    for name, split, ids, annotations in [
        ("development", "train", dev, train_annotations),
        (
            "validation",
            "validation",
            validation_bundle.manifest["sample_ids"],
            validation_bundle.records,
        ),
    ]:
        features = data[[positions[split, id_] for id_ in ids]]
        # Forward accepts no annotation, label, pose or source timestamp arguments.
        arrays = predict_arrays(model, inputs(features, view))
        with np.load(target / f"{name}-arrays.npz", allow_pickle=False) as saved:
            check(
                set(saved.files) == set(arrays)
                and all(np.array_equal(saved[key], out) for key, out in arrays.items()),
                f"Checkpoint arrays differ: {target.name} {name}",
            )
        reference = result["evaluations"][name]
        bundle = load_bundle(
            target / "engine",
            name,
            source_type="PREDICTION",
            expected_manifest_sha256=reference["manifest_sha256"],
        )
        scope = {
            "id": "RetailAction",
            "revision": feature_manifest["dataset_revision"],
            "split": split,
        }
        model_ref = bundle.manifest["model"]
        check(
            bundle.manifest["dataset"] == scope
            and bundle.manifest["sample_ids"] == ids
            and set(bundle.manifest["coverage"].values()) == {"PROCESSED"}
            and model_ref["checkpoint_sha256"] == result["checkpoint_sha256"]
            and model_ref["preprocess_sha256"] == lineage["preprocess_sha256"],
            "Wrong prediction artifact scope",
        )
        records, scores = prediction_records(
            arrays,
            ids,
            "masked_mean_pair" if view == "paired_concat" else view,
            model_ref,
            settings["threshold"],
        )
        for row in records:
            row["dataset"]["split"] = split
        check(
            records == list(bundle.records)
            and len(ids) == reference["sample_count"]
            and len(records) == reference["event_count"],
            "Prediction replay differs",
        )
        actual = {
            id_: [event["label"] for event in source_rows[split, id_]["labels"]] for id_ in ids
        }
        metric = evaluate_events(
            records,
            annotations,
            scope,
            sample_ids=ids,
            tiou_threshold=settings["tiou"],
            point_threshold=None,
        )
        metric["clip_scores"] = evaluate_clip_scores(
            scores, actual, threshold=settings["threshold"], scope=scope
        )
        historical = read(target / f"{name}-evaluation.json")
        check(
            metric
            == {k: v for k, v in historical.items() if k not in ("runtime", "qualification")},
            "Recomputed run metrics differ",
        )
        presence = metric["presence"]
        specificity = presence["tn"] / presence["negative_clips"]
        macro = metric["clip_classification"]["macro"]["f1"]
        temporal = metric["temporal"]["micro"]["f1"]
        check(
            macro == reference["macro_f1"]
            and temporal == reference["temporal_f1"]
            and presence["f1"] == reference["presence_f1"],
            "Summary diverges from evaluation data",
        )
        evaluation[name] = {
            "predictions_exact": True,
            "arrays_exact": True,
            "metrics_exact": True,
            "presence_f1": presence["f1"],
            "balanced_accuracy": (presence["recall"] + specificity) / 2,
            "macro_f1": macro,
            "temporal_f1": temporal,
            "clip_per_class": metric["clip_classification"]["per_class"],
        }
        if name == "validation":
            validation_labels = _labels(records, ids)
            diagnostics = evaluate_research(bundle, validation_bundle)
    return {
        "specification": spec,
        "checkpoint_sha256": result["checkpoint_sha256"],
        "evaluations": evaluation,
        "validation_diagnostics": diagnostics,
    }, validation_labels


def replay_candidates(
    report, canonical, data_root, expected_registry, review_sha, require_complete
):
    (
        registry,
        metadata,
        data,
        positions,
        rows,
        source,
        annotation,
        dev,
        origins,
        cache_check,
        support,
    ) = _input_lineage(report, canonical, data_root, expected_registry, review_sha)
    torch.set_num_threads(registry["training"]["torch_threads"])
    torch.use_deterministic_algorithms(True)
    dev_truth = _dev_truth(source, rows, dev, metadata["dataset_revision"])
    registry_path = report / "EXPERIMENT_REGISTRY.json"
    runs, label_index = {}, {}
    for path in sorted((report / "TRAINING_RESULTS").glob("*/result.json")):
        detail, labels = _replay_run(
            path.parent,
            report,
            registry_path,
            registry["training"],
            metadata,
            data,
            positions,
            rows,
            annotation,
            dev,
            dev_truth,
        )
        run_spec = detail["specification"]
        key = run_spec["candidate"], run_spec["view"], run_spec["seed"]
        check(key not in label_index, "Duplicate candidate/configuration/seed")
        label_index[key] = labels
        runs[path.parent.name] = detail
    registered = {(row["candidate"], row["view"], row["seed"]): row for row in registry["matrix"]}
    group = defaultdict(list)
    for row in runs.values():
        spec = row["specification"]
        key = spec["candidate"], spec["view"], spec["seed"]
        if key in registered:
            check(spec == registered[key], "Run differs from registration")
        group[key[:2]].append(row)
    seeds = set(registry["training"]["seed_policy"])
    complete, summaries = {}, {}

    def stats(values):
        return {"mean": mean(values), "sample_stddev": stdev(values) if len(values) > 1 else None}

    for (candidate, view), records in group.items():
        actual_seeds = {record["specification"]["seed"] for record in records}
        check(actual_seeds <= seeds, "Unexpected seed")
        if actual_seeds == seeds:
            complete[candidate, view] = records
        values = [record["evaluations"] for record in records]
        output = {}
        for domain in ("development", "validation"):
            fields = ("macro_f1", "presence_f1", "balanced_accuracy", "temporal_f1")
            output[domain] = {}
            for key in fields:
                scores = [row[domain][key] for row in values]
                output[domain][key] = stats(scores)
            output[domain]["clip_per_class"] = {
                label: {
                    metric: stats([row[domain]["clip_per_class"][label][metric] for row in values])
                    for metric in ("precision", "recall", "f1")
                }
                for label in CLASSES
            }
        summaries[f"{candidate}/{view}"] = {
            "n": len(records),
            "seeds": sorted(actual_seeds),
            **output,
        }
    train_order = {}
    for candidate in ("A", "B", "C"):
        if (candidate, "masked_mean_pair") in complete:
            row = summaries[f"{candidate}/masked_mean_pair"]["development"]
            train_order[candidate] = tuple(
                row[key]["mean"] for key in ("macro_f1", "balanced_accuracy", "temporal_f1")
            )
    selected = max(sorted(train_order), key=train_order.get) if len(train_order) == 3 else None
    selection_path = report / "DEVELOPMENT_SELECTION.json"
    if selection_path.is_file():
        declared = read(selection_path)
        check(
            selected == declared["selected"] and not declared["selection_uses_validation"],
            "Development selection differs",
        )
        declared_keys = declared["development_selection_keys_macro_balanced_temporal"]
        check(
            set(declared_keys) == set(train_order)
            and all(
                np.allclose(declared_keys[key], values, atol=1e-15, rtol=0.0)
                for key, values in train_order.items()
            ),
            "Development selection aggregate differs",
        )
    allowed = set(registered)
    if selected:
        allowed.update(
            (selected, view, seed)
            for view in registry["phase2_ablation"]["views"]
            for seed in seeds
        )
    check(set(label_index) <= allowed, "Unregistered experiment run")
    if require_complete:
        check(
            len(runs) == len(allowed) == 21
            and set(label_index) == allowed
            and selection_path.is_file(),
            "Incomplete registered phase matrix",
        )
    truth = _labels(annotation.records, annotation.manifest["sample_ids"])
    paired, paired_macro = {}, {}
    if selected:
        for seed in sorted(seeds):
            primary = label_index[selected, "masked_mean_pair", seed]
            for view in registry["phase2_ablation"]["views"]:
                if (selected, view, seed) in label_index:
                    peer = label_index[selected, view, seed]
                    paired[f"{view}-s{seed}"] = bootstrap(truth, peer, primary, seed)
                    paired_macro[f"{view}-s{seed}"] = _paired_macro_bootstrap(
                        truth, peer, primary, seed
                    )
    return {
        "status": "PASS" if len(runs) == 21 else "PARTIAL",
        "asset_class": "real",
        "runtime_agent": "/root/front",
        "role_assignment": "prompt QA",
        "registry_sha256": expected_registry,
        "source_review_sha256": review_sha,
        "test_used": False,
        "feature_sha256": metadata["feature_sha256"],
        "feature_origins": origins,
        "feature_values": cache_check,
        "selected_cohort_support": support,
        "verified_view_lineage_records": 2 * len(positions),
        "replayed_runs": len(runs),
        "paired_presence_bootstrap_by_seed": paired,
        "paired_clip_macro_bootstrap_by_seed": paired_macro,
        "selected_by_train_development": selected,
        "train_development_selection_keys": train_order,
        "summaries": summaries,
        "runs": runs,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--canonical", type=Path, required=True)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--expected-registry-sha256", required=True)
    parser.add_argument("--expected-source-review-sha256", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--require-complete", action="store_true")
    args = parser.parse_args()
    report = args.report.resolve(strict=True)
    if args.out.exists() or not args.out.resolve().is_relative_to(report / "EVIDENCE"):
        parser.error("Use a fresh path under the RA-03 evidence directory")
    result = replay_candidates(
        report,
        args.canonical.resolve(),
        args.data_root.resolve(),
        args.expected_registry_sha256,
        args.expected_source_review_sha256,
        args.require_complete,
    )
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")
    print(f"RA-03 independent replay: {result['replayed_runs']} run(s), {result['status']}")


if __name__ == "__main__":
    main()
