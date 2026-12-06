"""Aggregate the complete frozen RA-03 matrix without fitting or choosing a seed."""

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean, stdev

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), "D:/Đồ án liên ngành"]

from packages.retailaction_events.bundle import load_bundle
from packages.retailaction_research_evaluation import distribution, evaluate_research

CLASSES = ("take", "put", "touch")
SEEDS = (1702, 1703, 1704)
VIEWS = ("rank0", "rank1", "paired_concat")
BOOTSTRAP_COUNT = 500
BOOTSTRAP_SEED = 1702


def read(document):
    return json.loads(document.read_text(encoding="utf-8"))


def run_key(value):
    return tuple(value[field] for field in ("candidate", "cohort", "seed", "view"))


def count_comparison(predicted, expected, ids):
    errors = [predicted[key] - expected[key] for key in ids]
    negative_ids = {key for key in ids if expected[key] == 0}
    return {
        "samples": len(ids),
        "reference_events": sum(expected.values()),
        "proposals": sum(predicted.values()),
        "signed_count_error": distribution(errors),
        "absolute_count_error": distribution([abs(error) for error in errors]),
        "exact_count_clips": errors.count(0),
        "overcount_clips": sum(error > 0 for error in errors),
        "undercount_clips": sum(error < 0 for error in errors),
        "negative_clips": len(negative_ids),
        "negative_clips_with_proposals": sum(predicted[key] > 0 for key in negative_ids),
        "proposals_on_negative_clips": sum(predicted[key] for key in negative_ids),
    }


def count_analysis(records, annotations, ids):
    predicted = Counter(row["sample_id"] for row in records)
    expected = Counter(row["sample_id"] for row in annotations)
    result = count_comparison(predicted, expected, ids)
    result["classes"] = {}
    for label in CLASSES:
        proposals = [row for row in records if row["action_class"] == label]
        targets = [row for row in annotations if row["action_class"] == label]
        result["classes"][label] = count_comparison(
            Counter(row["sample_id"] for row in proposals),
            Counter(row["sample_id"] for row in targets),
            ids,
        )
        result["classes"][label]["uncalibrated_proposal_confidence"] = distribution(
            [row["confidence"] for row in proposals]
        )
    result["uncalibrated_proposal_confidence"] = distribution(
        [row["confidence"] for row in records]
    )
    return result


def membership(records, ids):
    classes_by_id = defaultdict(set)
    for row in records:
        classes_by_id[row["sample_id"]].add(row["action_class"])
    return np.array([[label in classes_by_id[key] for label in CLASSES] for key in ids])


def presence_and_macro(truth, predictions):
    presence_truth, presence_pred = truth.any(axis=1), predictions.any(axis=1)
    tp, positives = (
        np.sum(presence_truth & presence_pred),
        np.sum(presence_truth) + np.sum(presence_pred),
    )
    class_tp = np.sum(truth & predictions, axis=0)
    totals = np.sum(truth, axis=0) + np.sum(predictions, axis=0)
    macro = np.divide(2 * class_tp, totals, out=np.zeros(len(CLASSES)), where=totals > 0).mean()
    return np.array([2 * tp / positives if positives else 0, macro])


def paired_bootstrap(truth, reference, candidate):
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    differences = []
    for _ in range(BOOTSTRAP_COUNT):
        indices = rng.integers(0, len(truth), len(truth))
        differences.append(
            presence_and_macro(truth[indices], candidate[indices])
            - presence_and_macro(truth[indices], reference[indices])
        )
    deltas = presence_and_macro(truth, candidate) - presence_and_macro(truth, reference)
    intervals = np.quantile(differences, [0.025, 0.975], axis=0).T
    return {
        "replicates": BOOTSTRAP_COUNT,
        "seed": BOOTSTRAP_SEED,
        "resampling_unit": "paired validation clip",
        "conditional_on_fixed_models_and_cohort": True,
        "metrics": {
            name: {"candidate_minus_reference": float(delta), "percentile_95": interval.tolist()}
            for name, delta, interval in zip(
                ("presence_f1", "macro_f1"), deltas, intervals, strict=True
            )
        },
    }


def scalars(evaluation):
    presence = evaluation["presence"]
    values = {
        "specificity": presence["specificity"],
        "balanced_presence_accuracy": presence["balanced_accuracy"],
        "presence_f1": presence["f1"],
        "false_positive_no_action": presence["fp_negative"],
        "macro_f1": evaluation["clip_classification"]["macro"]["f1"],
        "temporal_f1": evaluation["temporal"]["micro"]["f1"],
    }
    for label in CLASSES:
        result = evaluation["clip_classification"]["per_class"][label]
        values.update(
            {f"{label}_{measure}": result[measure] for measure in ("precision", "recall", "f1")}
        )
    return values


def summarize_group(items):
    by_metric = defaultdict(list)
    for seed, evaluation in items:
        for metric, value in scalars(evaluation).items():
            by_metric[metric].append((seed, value))
    summary = {}
    for metric, pairs in by_metric.items():
        values = [value for _, value in pairs]
        summary[metric] = {
            "by_seed": dict(pairs),
            "mean": mean(values),
            "sample_std": stdev(values),
            "min": min(values),
            "max": max(values),
        }
    return summary


def aggregate(report, baseline, baseline_supplement):
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    selection = read(report / "DEVELOPMENT_SELECTION.json")
    if selection["selection_uses_validation"] or selection["selected"] not in ("A", "B", "C"):
        raise ValueError("Train-only candidate choice is required")
    selected = selection["selected"]
    registered = {run_key(value) for value in registry["matrix"]}
    ablation = {(selected, "S1", seed, view) for view in VIEWS for seed in SEEDS}
    expected = registered | ablation
    observed = {}
    for path in sorted((report / "TRAINING_RESULTS").glob("*/result.json")):
        run = read(path)
        key = run_key(run)
        if key in observed:
            raise ValueError(f"Duplicate matrix run: {key}")
        if run["test_used"] or run["status"] != "PASS":
            raise ValueError(f"Unqualified run: {key}")
        observed[key] = (run, path.parent)
    if observed.keys() != expected or len(expected) != 21:
        raise ValueError(
            f"Incomplete matrix: missing {expected - observed.keys()}, extra {observed.keys() - expected}"
        )
    annotation = load_bundle(
        baseline / "engine", "annotations-validation", source_type="ANNOTATION"
    )
    base = load_bundle(baseline / "engine", "masked_mean_pair-validation", source_type="PREDICTION")
    base_evaluation = evaluate_research(base, annotation)
    supplemental = read(baseline_supplement)
    if supplemental["models"]["masked_mean_pair-validation"] != base_evaluation:
        raise ValueError("RA-02 validation diagnostics differ from verified baseline replay")
    ids = annotation.manifest["sample_ids"]
    if len(ids) != 1277:
        raise ValueError("Unexpected validation support")
    truth = membership(annotation.records, ids)
    base_proposals = membership(base.records, ids)
    groups = defaultdict(list)
    validations = {}
    predictions = {}
    comparisons = {}
    for key, (run, root) in sorted(observed.items()):
        bundle = load_bundle(
            root / "engine",
            "validation",
            source_type="PREDICTION",
            expected_manifest_sha256=run["evaluations"]["validation"]["manifest_sha256"],
        )
        evaluation = evaluate_research(bundle, annotation)
        for metric, internal in (
            ("presence_f1", evaluation["presence"]["f1"]),
            ("macro_f1", evaluation["clip_classification"]["macro"]["f1"]),
            ("temporal_f1", evaluation["temporal"]["micro"]["f1"]),
        ):
            if run["evaluations"]["validation"][metric] != internal:
                raise ValueError(
                    f"Evaluation summary disagrees with immutable bundle: {key}/{metric}"
                )
        name = root.name
        groups[(run["candidate"], run["view"])].append((run["seed"], evaluation))
        validations[name] = {
            "run_path": str(root.relative_to(report)),
            "run": {field: value for field, value in run.items() if field != "training_history"},
            "development_summary": run["evaluations"]["development"],
            "validation_metrics": evaluation,
            "event_count_analysis": count_analysis(bundle.records, annotation.records, ids),
        }
        predictions[key] = membership(bundle.records, ids)
        comparisons[name] = {
            "vs_ra02_pair": paired_bootstrap(truth, base_proposals, predictions[key])
        }
    for key in sorted(ablation):
        candidate, cohort, seed, _ = key
        reference = candidate, cohort, seed, "masked_mean_pair"
        name = observed[key][1].name
        comparisons[name]["vs_same_seed_masked_mean_pair"] = paired_bootstrap(
            truth,
            predictions[reference],
            predictions[key],
        )
    return {
        "asset_class": "real",
        "qualification": "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST",
        "official_benchmark": False,
        "test_used": False,
        "expected_runs": len(expected),
        "run_count": len(validations),
        "selection": selection,
        "baseline": {
            "validation_metrics": base_evaluation,
            "event_count_analysis": count_analysis(base.records, annotation.records, ids),
            "supplemental_protocol": base_evaluation["protocol"],
        },
        "groups": {
            "/".join(group): summarize_group(items) for group, items in sorted(groups.items())
        },
        "runs": validations,
        "paired_clip_bootstrap": comparisons,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists():
        raise FileExistsError(args.out)
    output = aggregate(
        args.report, args.baseline, args.report / "EVIDENCE/baseline-supplemental-validation.json"
    )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(output, stream, indent=2, allow_nan=False)
        stream.write("\n")


if __name__ == "__main__":
    main()
