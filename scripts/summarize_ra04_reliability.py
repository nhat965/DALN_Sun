"""Summarize completed RA-04 families on frozen validation and train-development scopes."""

import argparse
import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean, stdev

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(ROOT), str(CANONICAL)]

from packages.retailaction_events.bundle import load_bundle
from packages.retailaction_reliability_evaluation import compare_matches
from packages.retailaction_reliability_evaluation.bootstrap import paired_presence_bootstrap
from packages.retailaction_reliability_evaluation.thresholds import raw_presence_pr
from packages.retailaction_research_evaluation import distribution, evaluate_research

VARIANTS = ("ungated", "fixed", "event_only_selected", "selected")
CLASSES = ("take", "put", "touch")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def scope_counts(prediction, annotation):
    ids = annotation.manifest["sample_ids"]
    p = Counter(row["sample_id"] for row in prediction)
    a = Counter(row["sample_id"] for row in annotation.records)
    errors = [p[key] - a[key] for key in ids]
    return {
        "clips": len(ids),
        "proposals": len(prediction),
        "annotation_events": len(annotation.records),
        "negative_clips_with_proposals": sum(a[key] == 0 and p[key] > 0 for key in ids),
        "negative_clips_proposals": sum(p[key] for key in ids if a[key] == 0),
        "signed_error_per_clip": distribution(errors),
        "absolute_error_per_clip": distribution([abs(err) for err in errors]),
        "exact_count_clips": errors.count(0),
        "confidence_uncalibrated": distribution([row["confidence"] for row in prediction]),
        "annotation_by_class": Counter(row["action_class"] for row in annotation.records),
        "proposal_by_class": Counter(row["action_class"] for row in prediction),
    }


def simple(scores):
    presence = scores["presence"]
    return {
        "presence_f1": presence["f1"],
        "presence_precision": presence["precision"],
        "sensitivity": presence["recall"],
        "specificity": presence["specificity"],
        "balanced_accuracy": presence["balanced_accuracy"],
        "false_positive_rate": 1 - presence["specificity"],
        "fp_negative": presence["fp"],
        "fn_positive": presence["fn"],
        "macro_f1": scores["clip_classification"]["macro"]["f1"],
        "temporal_f1": scores["temporal"]["micro"]["f1"],
        **{
            f"{label}_{metric}": scores["clip_classification"]["per_class"][label][metric]
            for label in CLASSES
            for metric in ("precision", "recall", "f1")
        },
    }


def summarize(rows):
    groups = {}
    for key in rows[0]:
        values = [row[key] for row in rows]
        groups[key] = {
            "mean": mean(values),
            "std_sample": stdev(values),
            "min": min(values),
            "max": max(values),
        }
    return groups


def scope_pr(target, result, annotation):
    scope = result["inference"]["validation"]
    path = target / "validation-raw.npz"
    if (
        digest(path) != scope["arrays_sha256"]
        or scope["sample_ids"] != annotation.manifest["sample_ids"]
    ):
        raise ValueError(f"Raw validation lineage mismatch: {target.name}")
    with np.load(path, allow_pickle=False) as archive:
        if "presence_logits" not in archive.files:
            return None
        logits = np.clip(archive["presence_logits"].astype(np.float64), -700, 700)
    truth = defaultdict(set)
    for event in annotation.records:
        truth[event["sample_id"]].add(event["action_class"])
    ids = scope["sample_ids"]
    return raw_presence_pr(ids, 1 / (1 + np.exp(-logits)), [truth[key] for key in ids])


def validation_row(target, variant, annotation, result):
    bundle = load_bundle(target / "engine", "validation-" + variant, source_type="PREDICTION")
    if not bundle.manifest["model"]["checkpoint_sha256"] == result["checkpoint_sha256"]:
        raise ValueError(f"Prediction checkpoint mismatch: {target.name}/{variant}")
    stored = read(target / f"validation-{variant}-evaluation.json")
    supplemental = evaluate_research(bundle, annotation)
    for metric, actual in simple(supplemental).items():
        if metric.startswith(("take_", "put_", "touch_")):
            label, field = metric.split("_", 1)
            previous = stored["clip_classification"]["per_class"][label][field]
        elif metric in ("presence_f1", "sensitivity", "fp_negative", "fn_positive"):
            field = {
                "presence_f1": "f1",
                "sensitivity": "recall",
                "fp_negative": "fp",
                "fn_positive": "fn",
            }[metric]
            previous = stored["presence"][field]
        else:
            continue
        if not np.isclose(previous, actual, atol=0, rtol=0):
            raise ValueError(
                f"Saved metric differs from sealed export: {target.name}/{variant}/{metric}"
            )
    return bundle, {
        "metrics": simple(supplemental),
        "operating_point": stored["reliability"]["operating_point"],
        "gate_caused_positive_fn": stored["reliability"]["gate_caused_positive_fn"],
        "gate_removed_negative_fp": stored["reliability"]["gate_removed_negative_fp"],
        "bundle_manifest_sha256": bundle.manifest_sha256,
        "event_count": scope_counts(bundle.records, annotation),
        "diagnostics": supplemental,
    }


def baseline_bundle(baseline, historical_b, seed):
    return (
        load_bundle(
            historical_b / f"b-s1-s{seed}-masked-mean-pair/engine",
            "validation",
            source_type="PREDICTION",
        )
        if seed is not None
        else load_bundle(
            baseline / "engine",
            "masked_mean_pair-validation",
            source_type="PREDICTION",
        )
    )


def summarize_run(target, result, decision, annotation, original, b):
    run = {
        "result": {k: v for k, v in result.items() if k != "training_history"},
        "raw_head_presence_pr": scope_pr(target, result, annotation),
        "variants": {},
    }
    bundles = {}
    for name in VARIANTS:
        bundle, row = validation_row(target, name, annotation, result)
        bundles[name] = bundle
        run["variants"][name] = row
    rows = run["variants"]
    if rows["selected"]["operating_point"] != {
        "presence": decision["selected"]["presence_threshold"],
        "event": decision["selected"]["event_threshold"],
    }:
        raise ValueError(f"Expected shared train-dev operating point: {target.name}")
    gate = rows["selected"]
    same_cut = rows["event_only_selected"]
    if gate["operating_point"]["event"] != same_cut["operating_point"]["event"]:
        raise ValueError("Cannot isolate gate from event cut")
    if (
        same_cut["metrics"]["fp_negative"] - gate["metrics"]["fp_negative"]
        != gate["gate_removed_negative_fp"]
        or gate["metrics"]["fn_positive"] - same_cut["metrics"]["fn_positive"]
        != gate["gate_caused_positive_fn"]
    ):
        raise ValueError("Gating isolation counts differ")
    run["development_operating_point"] = read(target / "development-selected-evaluation.json")[
        "reliability"
    ]
    run["contact_common_selected"] = {
        label: compare_matches(ref, bundles["selected"], annotation)
        for label, ref in (("RA02", original), ("RA03_B_same_seed", b))
    }
    run["bootstrap_selected"] = {
        label: paired_presence_bootstrap(ref, bundles["selected"], annotation)
        for label, ref in (
            ("RA02", original),
            ("RA03_B_same_seed", b),
            ("gate_off_at_same_event_cut", bundles["event_only_selected"]),
        )
    }
    return run


def aggregate(report, baseline, historical_b, families):
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    seeds = registry["seeds"]
    annotation = load_bundle(
        baseline / "engine",
        "annotations-validation",
        source_type="ANNOTATION",
        expected_manifest_sha256=registry["historical_pins"]["ra02_annotation_manifest"],
    )
    original = baseline_bundle(baseline, historical_b, None)
    reference = {seed: baseline_bundle(baseline, historical_b, seed) for seed in seeds}
    result = {
        "asset_class": "real",
        "registry_sha256": digest(report / "EXPERIMENT_REGISTRY.json"),
        "qualification": "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST",
        "validation_samples": len(annotation.manifest["sample_ids"]),
        "test_used": False,
        "baseline": {},
        "families": {},
    }
    for key, source in [
        ("RA02", original),
        *[(f"RA03_B_{seed}", reference[seed]) for seed in seeds],
    ]:
        metrics = evaluate_research(source, annotation)
        result["baseline"][key] = {
            "metrics": simple(metrics),
            "event_count": scope_counts(source.records, annotation),
            "diagnostics": metrics,
        }
    for family in families:
        selection_path = report / f"VALIDATION_RESULTS/{family.lower()}-selection.json"
        decision = read(selection_path)
        if (
            decision["used_validation"]
            or decision["selection_scope"] != "train/DEV_MODEL_SELECTION1024"
        ):
            raise ValueError(f"Invalid threshold selection scope: {family}")
        runs = {}
        for seed in seeds:
            target = report / f"TRAINING_RESULTS/{family.lower()}-s{seed}"
            recorded = read(target / "result.json")
            if (
                recorded["status"] != "PASS"
                or recorded["family"] != family
                or recorded["seed"] != seed
                or recorded["test_used"]
            ):
                raise ValueError(f"Unqualified run: {target.name}")
            runs[str(seed)] = summarize_run(
                target, recorded, decision, annotation, original, reference[seed]
            )
        result["families"][family] = {
            "threshold_selection": decision["selected"],
            "threshold_status": decision["status"],
            "threshold_receipt_sha256": digest(selection_path),
            "by_seed": runs,
            "validation_summary": {
                variant: summarize([run["variants"][variant]["metrics"] for run in runs.values()])
                for variant in VARIANTS
            },
        }
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--canonical", type=Path, default=CANONICAL)
    parser.add_argument("--families", choices=("E1", "E2", "E3", "E4"), nargs="+", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists() or len(args.families) != len(set(args.families)):
        parser.error("Use a fresh output and list each completed family once")
    prior = args.canonical / "reports/generated"
    result = aggregate(
        args.report,
        prior / "ra-02-retailaction/cpu-baseline-v1",
        prior / "ra-03-retailaction/TRAINING_RESULTS",
        args.families,
    )
    with args.out.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(result, stream, indent=2, allow_nan=False)
        stream.write("\n")


if __name__ == "__main__":
    main()
