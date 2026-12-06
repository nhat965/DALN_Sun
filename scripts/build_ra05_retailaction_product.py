"""Add an eligible RA-05 checkpoint to a fresh snapshot of the sealed RA-04 product."""

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from packages.retailaction_events import load_bundle, summarize_bundle
from scripts.build_ra03_retailaction_product import read_baseline
from scripts.build_ra04_retailaction_product import presence_detail
from scripts.build_retailaction_product import (
    CLASSES,
    RANKS,
    SCOPE,
    group_bundle,
    product_summary,
    publish,
    read_asset,
    require,
)

MODEL_ID = "candidate_ra05"
QUALIFICATION = "BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE"


def evaluation_detail(report, grouped, annotations, ids, threshold):
    presence, reliability = report["presence"], report["reliability"]
    count = len(ids)
    delta = [len(grouped.get(sid, ())) - len(annotations.get(sid, ())) for sid in ids]
    require(report["dataset"] == SCOPE and presence["n"] == count
            and reliability["sample_count"] == count and reliability["proposal_count"] == sum(map(len, grouped.values())),
            "RA05 evaluation scope or proposal count mismatch")
    require(reliability["presence_threshold"] == threshold["presence_threshold"]
            and reliability["event_threshold"] == threshold["event_threshold"], "RA05 operating point mismatch")
    require(reliability["count_mae"] == sum(map(abs, delta)) / count
            and reliability["count_bias"] == sum(delta) / count, "RA05 count metrics mismatch")
    checked_presence = presence_detail(presence)
    require(checked_presence["specificity"] == reliability["specificity"]
            and (presence["recall"] + reliability["specificity"]) / 2 == reliability["balanced_accuracy"]
            and 0 <= reliability["gate_caused_positive_fn"] <= presence["fn_positive"],
            "RA05 presence metrics mismatch")
    return {
        "protocol": report["protocol"], "presence": checked_presence,
        "per_class": {action: report["clip_classification"]["per_class"][action] for action in CLASSES},
        "temporal": {"status": report["temporal"]["status"], "micro": report["temporal"].get("micro"),
                     "threshold": report["thresholds"]["temporal_iou"]},
        "point_error_by_view": {rank: report["point_error_by_view"][rank] for rank in RANKS},
        "gate": {"positive_false_negatives": reliability["gate_caused_positive_fn"],
                 "positive_clips": presence["positive_clips"]},
        "count_error": {"mae": reliability["count_mae"], "bias": reliability["count_bias"], "samples": count},
        "balanced_accuracy": reliability["balanced_accuracy"],
    }


def build(baseline, baseline_pin, report_root, selection_pin, evaluation_pin, output):
    manifest, assets = read_baseline(baseline, baseline_pin)
    require(set(assets["events.json"]["models"]) == {"rank0", "rank1", "masked_mean_pair", "candidate", "candidate_ra04"}
            and "ra03_candidate" in manifest["inputs"] and "ra04_candidate" in manifest["inputs"],
            "Expected RA04 continuity snapshot")
    selection, selection_sha = read_asset(report_root / "MODEL_SELECTION.json")
    family = selection["family"]
    require(selection_sha == selection_pin and family and family in selection["development_keys"]
            and family in selection["completed_families"] and selection["qualification"] == QUALIFICATION
            and selection["used_validation"] is False and selection["default_promotion"] is False
            and selection["export_seed"] == 1702, "No eligible RA05 model")
    require(isinstance(family, str) and family.isascii() and family.replace("_", "").isalnum(), "Invalid family ID")
    run_name = f"{family.lower().replace('_', '-')}-s1702"
    decision, decision_sha = read_asset(report_root / "VALIDATION_RESULTS" / f"{family.lower()}-selection.json")
    require(decision_sha == selection["threshold_receipt_sha256"][family]
            and decision["feasible"] is True and decision["used_validation"] is False
            and decision["registry_sha256"] == selection["registry_sha256"]
            and decision["selection_scope"] == "train/DEV_MODEL_SELECTION1024", "RA05 threshold receipt mismatch")
    run = report_root / "TRAINING_RESULTS" / run_name
    evaluation, evaluation_sha = read_asset(run / "validation-selected-evaluation.json")
    require(evaluation_sha == evaluation_pin, "RA05 evaluation pin mismatch")
    result, result_sha = read_asset(run / "result.json")
    before_valid, _ = read_asset(run / "result-before-validation.json")
    validation = result["inference"]["validation"]
    require(result == {**before_valid, "inference": {**before_valid["inference"], "validation": validation}}
            and "validation" not in before_valid["inference"]
            and result["status"] == "PASS" and result["phase"] == "train" and result["checkpoint_exact"] is True
            and result["parameter_max_delta"] > 0 and result["optimizer_updates"] > 0
            and result["family"] == family and result["seed"] == 1702 and result["test_used"] is False
            and validation["test_used"] is False and validation["selection_sha256"] == selection_sha
            and result["metadata"]["registry_sha256"] == selection["registry_sha256"],
            "RA05 checkpoint lineage mismatch")
    ids = [sample["sample_id"] for sample in assets["samples.json"]["samples"]]
    require(ids == validation["sample_ids"] and len(ids) == manifest["sample_count"], "RA05 validation order mismatch")
    bundle = load_bundle(run / "engine", "validation-selected", source_type="PREDICTION",
                         expected_manifest_sha256=evaluation["prediction_manifest_sha256"])
    grouped = group_bundle(bundle, ids)
    model = bundle.manifest["model"]
    checkpoint = run / "model.pt"
    require(checkpoint.resolve(strict=True) == checkpoint and 0 < checkpoint.stat().st_size <= 16 << 20,
            "Invalid learned checkpoint file")
    with checkpoint.open("rb") as stream:
        checkpoint_sha = hashlib.file_digest(stream, "sha256").hexdigest()
    _, config_sha = read_asset(report_root / "VIDEO_CACHE_CONFIG.json")
    require(checkpoint_sha == model["checkpoint_sha256"] == result["checkpoint_sha256"]
            and model["revision"] == f"ra05-{run_name}" and model["preprocess_sha256"] == config_sha,
            "RA05 prediction checkpoint binding mismatch")
    selected = {
        "status": "AVAILABLE", "name": f"RetailAction RA-05 {family}", "revision": model["revision"],
        "task": "EVENT_LOCALIZATION", "qualification": QUALIFICATION, "split": "validation",
        "sample_count": len(ids), "prediction_review_state": "UNREVIEWED",
    }
    overview = assets["overview.json"]
    event_asset = assets["events.json"]
    overview["evaluation"]["models"][MODEL_ID] = evaluation_detail(
        evaluation, grouped, event_asset["annotation"], ids, decision["selected"],
    )
    overview[MODEL_ID] = selected
    summary = product_summary(bundle.records, ids, "PREDICTION", scope_label=f"RetailAction validation · {len(ids)} samples",
                              wire_summary=summarize_bundle(bundle))
    event_asset["models"][MODEL_ID] = {"model": selected, "events": dict(grouped), "summary": summary}
    manifest["inputs"]["ra05_candidate"] = {
        "baseline_product_manifest_sha256": baseline_pin, "result_sha256": result_sha,
        "evaluation_sha256": evaluation_sha, "prediction_manifest_sha256": bundle.manifest_sha256,
        "checkpoint_sha256": checkpoint_sha, "selection_sha256": selection_sha,
        "threshold_receipt_sha256": decision_sha, "qualification": QUALIFICATION,
    }
    return publish(output, assets, manifest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("baseline", "report-root", "out"):
        parser.add_argument(f"--{name}", required=True, type=Path)
    for name in ("baseline", "selection", "evaluation"):
        parser.add_argument(f"--{name}-sha256", required=True)
    opts = parser.parse_args()
    digest = build(opts.baseline.absolute(), opts.baseline_sha256, opts.report_root.absolute(),
                   opts.selection_sha256, opts.evaluation_sha256, opts.out.absolute())
    print(json.dumps({"status": "AVAILABLE", "product_manifest_sha256": digest}))


if __name__ == "__main__":
    main()
