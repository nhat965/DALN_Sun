"""Read-only CPU replay of RA-06 diagnostic heads and held-out metrics."""

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import torch

STAGE = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(CANONICAL), str(STAGE)]

CLASSES = ("take", "put", "touch")


def read(path):
    return json.loads(path.read_bytes())


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check(condition, detail):
    if not condition:
        raise ValueError(detail)


def verify(path, pin):
    check(sha(path) == pin, f"Digest drift {path}")


def same(left, right):
    return bool(np.allclose(left, right, rtol=1e-6, atol=1e-7))


def auc_pairwise(scores, labels):
    differences = scores[labels][:, None] - scores[~labels][None, :]
    return float((np.sum(differences > 0) + 0.5 * np.sum(differences == 0)) / differences.size)


def auc_bootstrap_check(scores, labels, published):
    rng = np.random.default_rng(published["seed"])
    trials = []
    for _ in range(published["requested_replicates"]):
        draw = rng.integers(0, len(scores), len(scores))
        sampled, targets = scores[draw], labels[draw]
        positives, negatives = sampled[targets], np.sort(sampled[~targets])
        if len(positives) and len(negatives):
            lower = np.searchsorted(negatives, positives, side="left")
            upper = np.searchsorted(negatives, positives, side="right")
            trials.append(float((lower + upper).sum() / (2 * len(positives) * len(negatives))))
    check(
        len(trials) == published["valid_replicates"]
        and same(np.quantile(trials, [0.025, 0.975]), published["percentile95"]),
        "D2 bootstrap differs",
    )


def binary_qa(report, registry, feature_manifest, features):
    from packages.retailaction_presence_diagnostic import make_head
    from scripts.run_ra06_presence_diagnostic import cohort_ids, load_labels

    prior = report / "D2_DIAGNOSTIC"
    manifest = read(prior / "manifest.json")
    check(
        manifest["no_event_artifact"]
        and not manifest["validation_used"]
        and not manifest["test_used"],
        "D2 scope",
    )
    ids = cohort_ids()
    labels = load_labels(ids)
    lookup = {key: i for i, (_, key) in enumerate(feature_manifest["whole_keys"])}
    features = features["whole-l1.npy"]
    policy = registry["D2"]
    receipt = {}
    for alias in policy["cohorts"]:
        path = prior / alias
        result_file = path / "result.json"
        verify(result_file, manifest["cohorts"][alias])
        result = read(result_file)
        for name, digest in result["hashes"].items():
            verify(path / name, digest)
        state = torch.load(path / "head.pt", map_location="cpu", weights_only=True)
        check(state["metadata"] == result["lineage"] == manifest["lineage"], "D2 head lineage")
        model = make_head()
        model.load_state_dict(state["state_dict"], strict=True)
        model.eval()
        fit = features[[lookup[key] for key in ids[alias]]]
        center = fit.mean(0, dtype=np.float64).astype(np.float32)
        scale = np.maximum(fit.std(0, dtype=np.float64), 1e-5).astype(np.float32)
        with np.load(path / "scaler.npz", allow_pickle=False) as saved:
            check(np.array_equal(saved["mean"], center), f"D2 {alias} fit-only mean drift")
            check(np.array_equal(saved["scale"], scale), f"D2 {alias} standard deviations drift")
        for part, group in (("fit", alias), ("dev", "DEV")):
            x = (features[[lookup[key] for key in ids[group]]] - center) / scale
            with (
                torch.inference_mode(),
                np.load(path / f"{part}-scores.npz", allow_pickle=False) as saved,
            ):
                scores = model(torch.from_numpy(x)).squeeze(-1).sigmoid().numpy()
                check(
                    saved["sample_ids"].tolist() == ids[group]
                    and np.array_equal(saved["labels"], labels[group]),
                    "D2 labels/scope drift",
                )
                check(np.array_equal(scores, saved["score"]), "D2 scored checkpoint differs")
        y = labels["DEV"].astype(bool)
        cuts = scores >= policy["threshold"]
        counts = dict(
            zip(
                ("tp", "tn", "fp", "fn"),
                map(
                    int,
                    (
                        (cuts & y).sum(),
                        (~cuts & ~y).sum(),
                        (cuts & ~y).sum(),
                        (~cuts & y).sum(),
                    ),
                ),
                strict=True,
            )
        )
        fixed = result["metrics_at_fixed_half"]
        check(all(fixed[k] == val for k, val in counts.items()), "D2 fixed confusion drift")
        auc = auc_pairwise(scores, y)
        check(same(auc, result["development_roc_auc"]), "D2 AUC drift")
        auc_bootstrap_check(scores, y, result["development_roc_auc_bootstrap95"])
        curve = result["development_pr_curve_all_scores"]
        check(
            [row["threshold_inclusive"] for row in curve] == np.unique(scores)[::-1].tolist(),
            "D2 PR threshold grid drift",
        )
        for row in curve:
            active = scores >= row["threshold_inclusive"]
            true = int((active & y).sum())
            false = int((active & ~y).sum())
            check((true, false) == (row["tp"], row["fp"]), "D2 PR counts drift")
            check(
                same(
                    [row["precision"], row["recall"], row["fpr"]],
                    [true / (true + false), true / y.sum(), false / (~y).sum()],
                ),
                "D2 PR ordinates drift",
            )
        receipt[alias] = {
            "result_sha256": sha(result_file),
            "fit_and_development_scores_exact": True,
            "auc": auc,
            **counts,
        }
    return receipt


def temporal_group(p, target):
    if not len(p):
        return {"n": 0, "iou_mean": None, "start_mae": None, "end_mae": None}
    overlap = np.minimum(p[:, 1], target[:, 1]) - np.maximum(p[:, 0], target[:, 0])
    union = np.maximum(p[:, 1], target[:, 1]) - np.minimum(p[:, 0], target[:, 0])
    iou = np.divide(np.maximum(0, overlap), union, out=np.zeros_like(union), where=union > 0)
    mae = np.mean(abs(p - target), axis=0)
    return {
        "n": len(p),
        "iou_mean": float(iou.mean()),
        "start_mae": float(mae[0]),
        "end_mae": float(mae[1]),
    }


def match_metrics(actual, expected):
    check(set(actual) == set(expected), "Metric keys drift")
    for key, value in actual.items():
        other = expected[key]
        if isinstance(value, dict):
            match_metrics(value, other)
        elif isinstance(value, (float, np.floating)):
            check(same(value, other), f"Metric differs in {key}: {value} != {other}")
        else:
            check(value == other, f"Metric differs in {key}: {value} != {other}")


def crop_lineage(report, feature_manifest):
    path = report / "ORACLE_CROP_CACHE/manifest.json"
    verify(path, feature_manifest["oracle_manifest_sha256"])
    value = read(path)
    config_path = report / "ORACLE_CACHE_CONFIG.json"
    verify(config_path, value["config_sha256"])
    check(
        value["scope"] == "ORACLE_INTERVAL_DIAGNOSTIC"
        and value["use_as_event_engine_prediction"] is False
        and value["test_selected"] is False
        and value["original_validation_selected"] is False,
        "Oracle crop scope drift",
    )
    root = report / "ORACLE_INTERVAL_DIAGNOSTIC"
    cohorts = {}
    for group, digest in read(config_path)["inputs"].items():
        cohort_path = root / f"{group}.json"
        verify(cohort_path, digest)
        cohort = read(cohort_path)
        check(cohort["use_as_event_engine_prediction"] is False, "Oracle boundary drift")
        cohorts[group] = cohort["events"]
    fit, dev, tiny = (cohorts[name] for name in ("S1", "DEV", "TINY_BALANCED"))
    check(
        len(fit) == 1220
        and len(dev) == 1000
        and len(tiny) == 24
        and {row["sample_id"] for row in fit}.isdisjoint(row["sample_id"] for row in dev)
        and all(row in fit for row in tiny),
        "Oracle clip split drift",
    )
    rows = fit + dev
    keys = [row["event_key"] for row in rows]
    check(
        rows == value["events"] and keys == value["event_keys"] == feature_manifest["event_keys"],
        "Cropped feature lineage drift",
    )
    fallbacks = 0
    for row, mapping in zip(rows, value["mappings"], strict=True):
        check(
            row["split"] == "train"
            and mapping["event_key"] == row["event_key"]
            and mapping["metadata_sha256"] == row["metadata_sha256"],
            "Oracle metadata mapping drift",
        )
        check(set(mapping["mapping"]) == {"rank0", "rank1"}, "Oracle paired views drift")
        for view in mapping["mapping"].values():
            count = view["frames"]
            progress = [index / max(count - 1, 1) for index in range(count)]
            selected = [i for i, u in enumerate(progress) if row["start"] <= u < row["end"]]
            originally_eligible = len(selected)
            if not selected:
                midpoint = (row["start"] + row["end"]) / 2
                selected = [min(range(count), key=lambda index: abs(progress[index] - midpoint))]
                fallbacks += 1
            expected = [selected[round(k * (len(selected) - 1) / 7)] for k in range(8)]
            check(
                view["encoded_indices"] == expected
                and view["unique_selected"] == len(set(expected))
                and view["eligible_frames"] == originally_eligible
                and view["nearest_midpoint_fallback"] is (originally_eligible == 0),
                "Oracle temporal crop sampling differs",
            )
    return cohorts, {
        "events": len(rows),
        "paired_mappings": len(rows) * 2,
        "midpoint_fallback_views": fallbacks,
    }


def classification_metrics(labels, scores):
    guesses = scores.argmax(1)
    confusion = [[int(np.sum((labels == i) & (guesses == j))) for j in range(3)] for i in range(3)]
    classes = {}
    for i, name in enumerate(CLASSES):
        predicted = sum(row[i] for row in confusion)
        support = sum(confusion[i])
        tp = confusion[i][i]
        classes[name] = {
            "tp": tp,
            "support": support,
            "precision": tp / predicted if predicted else 0.0,
            "recall": tp / support if support else None,
            "f1": 2 * tp / (support + predicted) if support + predicted else 0.0,
        }
    correct = sum(confusion[i][i] for i in range(3))
    return {
        "class_order": list(CLASSES),
        "confusion_true_rows_predicted_columns": confusion,
        "sample_count": len(labels),
        "correct": correct,
        "accuracy": correct / len(labels),
        "per_class": classes,
        "macro_f1_all_three_classes": sum(row["f1"] for row in classes.values()) / 3,
    }


def oracle_class_qa(report, cohorts, features, feature_manifest, registry, registry_sha):
    from packages.retailaction_oracle_classifier import Head

    out = report / "D1_DIAGNOSTIC"
    receipt_path = out / "result.json"
    receipt = read(receipt_path)
    check(
        receipt["registry_sha256"] == registry_sha
        and not receipt["test_used"]
        and receipt["scope"] == "ORACLE_INTERVAL_DIAGNOSTIC"
        and receipt["use_as_event_engine_prediction"] is False,
        "D1 oracle boundary drift",
    )
    positions = {key: i for i, key in enumerate(feature_manifest["event_keys"])}
    policy = registry["D1"]
    receipt_rows = {}
    for kind, filename in {
        "F0": "oracle-f0.npy",
        "L1": "oracle-l1.npy",
        "L2": "oracle-l2.npy",
        "MOBILENET": "oracle-mobilenet.npy",
    }.items():
        table = features[filename]
        if kind != "F0":
            table = table.mean(1).reshape(len(table), -1)
        observed = {}
        tiny = read(out / kind / "tiny/result.json")
        fit = tiny["fit_metrics"]
        gate = fit["correct"] >= 23 and min(row["tp"] for row in fit["per_class"].values()) >= 7
        check(tiny["expanded_technical_gate_open"] is gate, "D1 tiny gate differs")
        for phase, fitting in (("tiny", "TINY_BALANCED"), ("expanded", "S1")):
            path = out / kind / phase
            if phase == "expanded" and not gate:
                check(
                    not path.exists()
                    and receipt["representations"][kind][phase] == "NOT_RUN_TINY_GATE",
                    "D1 expansion occurred without gate",
                )
                continue
            result_file = path / "result.json"
            result = read(result_file)
            steps = policy[phase]["steps"]
            per_class_updates = steps * (8 if phase == "tiny" else 4)
            check(
                result == receipt["representations"][kind][phase]
                and result["phase"] == phase
                and result["scope"] == receipt["scope"]
                and result["use_as_event_engine_prediction"] is False,
                "D1 phase receipt differs",
            )
            check(
                result["optimizer_updates"] == steps
                and result["parameter_max_delta"] > 0
                and result["class_event_exposures"] == dict.fromkeys(CLASSES, per_class_updates),
                "D1 training receipts differ from frozen update plan",
            )
            state_path = path / "head.pt"
            verify(state_path, result["checkpoint_sha256"])
            checkpoint = torch.load(state_path, map_location="cpu", weights_only=True)
            model = Head(checkpoint["dimensions"]).eval()
            model.load_state_dict(checkpoint["state_dict"], strict=True)
            check(
                checkpoint["metadata"] == result["metadata"]
                and checkpoint["metadata"]["registry_sha256"] == registry_sha,
                "D1 checkpoint lineage differs",
            )
            scaler_path = path / "normalizer.npz"
            verify(scaler_path, result["normalizer_sha256"])
            keys = [row["event_key"] for row in cohorts[fitting]]
            check(result["metadata"]["fit_event_keys"] == keys, "D1 fitting IDs drift")
            fit_x = table[[positions[key] for key in keys]]
            with np.load(scaler_path, allow_pickle=False) as scaler:
                center, sigma = scaler["mean"], scaler["std"]
            check(
                np.array_equal(center, fit_x.mean(axis=0, dtype=np.float64).astype(np.float32))
                and np.array_equal(
                    sigma, np.maximum(fit_x.std(axis=0, dtype=np.float64), 1e-5).astype(np.float32)
                ),
                "D1 fit-only scaler differs",
            )
            design = (
                (("fit", fitting), ("dev", "DEV")) if phase == "expanded" else (("fit", fitting),)
            )
            for scope, alias in design:
                rows = cohorts[alias]
                ids = [row["event_key"] for row in rows]
                if scope == "dev":
                    check(ids == result["dev_event_keys"], "D1 development IDs drift")
                x = ((table[[positions[key] for key in ids]] - center) / sigma).astype(np.float32)
                labels = np.array([CLASSES.index(row["class"]) for row in rows])
                arrays = path / f"{scope}-scores.npz"
                verify(arrays, result[f"{scope}_scores_sha256"])
                with torch.inference_mode(), np.load(arrays, allow_pickle=False) as saved:
                    scores = model(torch.from_numpy(x)).softmax(-1).numpy()
                    check(
                        np.array_equal(scores, saved["scores"])
                        and np.array_equal(labels, saved["labels"]),
                        "D1 checkpoint/labels differ",
                    )
                match_metrics(classification_metrics(labels, scores), result[f"{scope}_metrics"])
            observed[phase] = {
                "result_sha256": sha(result_file),
                "checkpoint_sha256": sha(state_path),
                "checkpoint_scores_exact": True,
            }
        receipt_rows[kind] = {"tiny_gate": gate, "phases": observed}
    return {"result_sha256": sha(receipt_path), "representations": receipt_rows}


def temporal_qa(path, cohorts, features, feature_manifest):
    from packages.retailaction_spatial_diagnostics import BATCH, TemporalHead

    result_path = path / "d3.json"
    result = read(result_path)
    check(
        result["scope"] == "ORACLE_ACTION_SINGLE_EVENT_DIAGNOSTIC"
        and result["use_as_event_engine_prediction"] is False,
        "D3 oracle boundary",
    )
    check(bool(result["expanded"]) is result["tiny_gate"], "D3 gate drift")
    if not result["expanded"]:
        return {"result_sha256": sha(result_path), "tiny_gate": False}
    option = result["expanded"]
    checkpoint = path / "d3-final.pt"
    verify(checkpoint, option["checkpoint_sha256"])
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    model = TemporalHead().eval()
    model.load_state_dict(state["model"], strict=True)
    lookup = {key: i for i, (_, key) in enumerate(feature_manifest["whole_keys"])}
    fitting = [row for row in cohorts["S1"] if row["clip_event_count"] == 1]
    fitting_features = features["whole-l1.npy"][[lookup[row["sample_id"]] for row in fitting]]
    center = fitting_features.mean(axis=0, dtype=np.float64).astype(np.float32)
    sigma = fitting_features.std(axis=0, dtype=np.float64).astype(np.float32)
    scale = np.where(sigma < 1e-6, 1.0, sigma)
    check(
        np.array_equal(center, state["mean"].numpy())
        and np.array_equal(scale, state["scale"].numpy()),
        "D3 fit-only scaler drift",
    )
    targets = np.asarray([[row["start"], row["end"]] for row in fitting], dtype=np.float32)
    classes = np.array([row["class"] for row in fitting])
    class_means = {key: targets[classes == key].mean(0) for key in CLASSES}
    for alias, name in (("S1", "fitting"), ("DEV", "development")):
        rows = [row for row in cohorts[alias] if row["clip_event_count"] == 1]
        saved = read(path / f"d3-{name}-event-evidence.json")
        check(
            [row["event_key"] for row in saved] == [row["event_key"] for row in rows],
            "D3 evidence event keys",
        )
        values = features["whole-l1.npy"][[lookup[row["sample_id"]] for row in rows]]
        labels = np.asarray([row["class"] for row in rows])
        onehot = np.eye(3, dtype=np.float32)[[CLASSES.index(label) for label in labels]]
        x = np.column_stack(((values - state["mean"].numpy()) / state["scale"].numpy(), onehot))
        with torch.inference_mode():
            predicted = torch.cat(
                [model(chunk) for chunk in torch.from_numpy(x).split(BATCH)]
            ).numpy()
        expected = np.array([row["prediction"] for row in saved], dtype=np.float32)
        check(np.array_equal(predicted, expected), "D3 checkpoint differs")
        truth = np.asarray([[row["start"], row["end"]] for row in rows], dtype=np.float32)
        intervals = np.asarray([class_means[row["class"]] for row in rows])
        check(
            np.array_equal(truth, np.asarray([row["target"] for row in saved], dtype=np.float32))
            and np.array_equal(
                intervals, np.asarray([row["fitting_mean"] for row in saved], dtype=np.float32)
            ),
            "D3 target/baseline drift",
        )
        length = truth[:, 1] - truth[:, 0]
        for role, p in (("model", predicted), ("class_mean", intervals)):
            groups = {
                "all": temporal_group(p, truth),
                "classes": {
                    cls: temporal_group(p[labels == cls], truth[labels == cls]) for cls in CLASSES
                },
                "length": {
                    key: temporal_group(p[mask], truth[mask])
                    for key, mask in (
                        ("very_short_lt_0_125", length < 0.125),
                        ("medium_ge_0_125_lt_0_375", (length >= 0.125) & (length < 0.375)),
                        ("long_ge_0_375", length >= 0.375),
                    )
                },
            }
            match_metrics(groups, option[name][role])
    return {"result_sha256": sha(result_path), "tiny_gate": True, "both_scopes_replayed": True}


def contact_group(distance, rank, mask, selected):
    values = distance[mask[:, rank] & selected, rank]
    possible = int(selected.sum())
    return {
        "n": len(values),
        "eligible_events": possible,
        "coverage": len(values) / possible if possible else None,
        "mean": float(values.mean()) if len(values) else None,
        "median": float(np.median(values)) if len(values) else None,
        "p90": float(np.quantile(values, 0.90)) if len(values) else None,
    }


def contact_qa(path, cohorts, features, feature_manifest):
    from packages.retailaction_spatial_diagnostics import BATCH, ContactHead

    result_path = path / "d4.json"
    result = read(result_path)
    check(
        result["scope"] == "ORACLE_INTERVAL_CONDITIONED"
        and result["use_as_event_engine_prediction"] is False,
        "D4 oracle boundary",
    )
    lookup = {key: i for i, key in enumerate(feature_manifest["event_keys"])}
    ranks = ("rank0", "rank1")
    cohorts = {key: cohorts[key] for key in ("S1", "DEV")}
    target = {
        alias: np.asarray(
            [
                [
                    [row["contact_by_rank"][rank][axis] for axis in ("x", "y")]
                    if row["contact_available_by_rank"][rank]
                    else [0, 0]
                    for rank in ranks
                ]
                for row in rows
            ],
            dtype=np.float32,
        )
        for alias, rows in cohorts.items()
    }
    available = {
        alias: np.asarray(
            [[row["contact_available_by_rank"][rank] for rank in ranks] for row in rows]
        )
        for alias, rows in cohorts.items()
    }
    averages = np.stack(
        [target["S1"][available["S1"][:, rank], rank].mean(axis=0) for rank in range(2)]
    )
    receipt = {}
    for name, head in result["heads"].items():
        expanded = head["expanded"]
        check(bool(expanded) is head["tiny_gate"], "D4 technical gate drift")
        if not expanded:
            receipt[name] = {"tiny_gate": False}
            continue
        checkpoint = path / f"d4-{name}-final.pt"
        verify(checkpoint, expanded["checkpoint_sha256"])
        model = ContactHead(name).eval()
        model.load_state_dict(
            torch.load(checkpoint, map_location="cpu", weights_only=True)["model"], strict=True
        )
        for alias, scope in (("S1", "fitting"), ("DEV", "development")):
            rows = cohorts[alias]
            evidence = read(path / f"d4-{name}-{scope}-event-evidence.json")
            keys = [row["event_key"] for row in rows]
            x = features["oracle-l1-maps.npy"][[lookup[key] for key in keys]]
            mask = available[alias]
            truth = target[alias]
            with torch.inference_mode():
                predictions = torch.cat(
                    [model(chunk) for chunk in torch.from_numpy(x).split(BATCH)]
                ).numpy()
            check([row["event_key"] for row in evidence] == keys, "D4 evidence IDs drift")
            check(np.array_equal([row["available"] for row in evidence], mask), "D4 coverage drift")
            check(
                np.array_equal(
                    predictions,
                    np.asarray([row["prediction"] for row in evidence], dtype=np.float32),
                ),
                "D4 checkpoint predictions differ",
            )
            reference = np.broadcast_to(averages, truth.shape)
            check(
                np.array_equal(
                    reference,
                    np.asarray([row["fitting_mean"] for row in evidence], dtype=np.float32),
                ),
                "D4 constant differed from fitting-only baseline",
            )
            saved_truth = np.asarray(
                [[xy or [0, 0] for xy in row["target"]] for row in evidence], dtype=np.float32
            )
            check(np.array_equal(saved_truth, truth), "D4 target drift")
            classes = np.array([row["class"] for row in rows])
            for role, output in (("model", predictions), ("rank_mean", reference)):
                errors = np.sqrt(((output - truth) ** 2).sum(axis=-1))
                actual = {
                    str(rank): {
                        "all": contact_group(errors, rank, mask, np.ones(len(keys), dtype=bool)),
                        "classes": {
                            cls: contact_group(errors, rank, mask, classes == cls)
                            for cls in CLASSES
                        },
                        "common_event_ids": np.array(keys)[mask[:, rank]].tolist(),
                    }
                    for rank in range(2)
                }
                match_metrics(actual, expanded[scope][role])
        receipt[name] = {
            "tiny_gate": True,
            "both_scopes_replayed": True,
            "checkpoint_sha256": sha(checkpoint),
        }
    return {"result_sha256": sha(result_path), "heads": receipt}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--only", nargs="+", choices=("D1", "D2", "D3", "D4"), default=("D1", "D2", "D3", "D4")
    )
    args = parser.parse_args()
    check(not args.out.exists(), "Use fresh receipt")
    registry_path = args.report / "EXPERIMENT_REGISTRY.json"
    verify(registry_path, args.registry_sha)
    registry = read(registry_path)
    for relative, pin in registry["source_hashes"].items():
        path = CANONICAL / relative
        verify(path if path.exists() else STAGE / relative, pin)
    feature_root = args.report / "DIAGNOSTIC_FEATURES"
    feature_pin = registry["diagnostic_feature_manifest_sha256"]
    verify(feature_root / "manifest.json", feature_pin)
    feature_manifest = read(feature_root / "manifest.json")
    check(
        feature_manifest["test_selected"] is False
        and feature_manifest["original_validation_selected"] is False,
        "Feature split drift",
    )
    cohorts, oracle = crop_lineage(args.report, feature_manifest)
    features = {}
    for name, spec in feature_manifest["files"].items():
        file = feature_root / spec["path"]
        check(file.resolve().is_relative_to(feature_root.resolve()), "Escaping feature path")
        verify(file, spec["sha256"])
        features[name] = np.load(file, mmap_mode="r", allow_pickle=False)
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    results = {}
    if "D1" in args.only:
        results["D1"] = oracle_class_qa(
            args.report, cohorts, features, feature_manifest, registry, args.registry_sha
        )
    if "D2" in args.only:
        results["D2"] = binary_qa(args.report, registry, feature_manifest, features)
    if {"D3", "D4"} & set(args.only):
        for name, pin in registry["spatial_diagnostics"]["cohort_hashes"].items():
            path = args.report / "ORACLE_INTERVAL_DIAGNOSTIC" / f"{name}.json"
            verify(path, pin)
        path = args.report / "TRAINING_RESULTS/spatial-diagnostics-v1"
        if "D3" in args.only:
            results["D3"] = temporal_qa(path, cohorts, features, feature_manifest)
        if "D4" in args.only:
            results["D4"] = contact_qa(path, cohorts, features, feature_manifest)
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(
            {
                "asset_class": "real",
                "status": "PASS",
                "executor": "/root/front",
                "test_used": False,
                "registry_sha256": args.registry_sha,
                "feature_manifest_sha256": feature_pin,
                "oracle_lineage": oracle,
                "device": "cpu",
                "results": results,
            },
            stream,
            indent=2,
            allow_nan=False,
        )
        stream.write("\n")


if __name__ == "__main__":
    main()
