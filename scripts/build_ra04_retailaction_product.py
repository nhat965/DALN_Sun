"""Publish the selected RA-04 evaluation alongside the sealed RA-03 product."""

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from packages.retailaction_events import load_bundle, summarize_bundle
from scripts.build_ra03_retailaction_product import read_baseline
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

QUALIFICATION = "BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE"


def presence_detail(presence):
    n = presence["negative_clips"]
    require(n == presence["tn"] + presence["fp_negative"], "Negative cohort mismatch")
    return {key: presence[key] for key in ("precision", "recall", "f1", "support", "negative_clips", "fp_negative")} | {
        "specificity": presence["tn"] / n if n else None,
    }


def build(baseline, baseline_pin, previous_eval, selection_file, selection_pin,
          candidate, evaluation_pin, bundle_pin, output):
    manifest, assets = read_baseline(baseline, baseline_pin)
    legacy, legacy_eval_sha = read_asset(previous_eval)
    previous = manifest["inputs"]["ra03_candidate"]
    require(legacy_eval_sha == previous["evaluation_sha256"] and legacy["dataset"] == SCOPE,
            "RA03 evaluation pin or scope mismatch")
    selection, selection_sha = read_asset(selection_file)
    require(selection_sha == selection_pin and selection["qualification"] == QUALIFICATION
            and selection["used_validation"] is False and selection["default_promotion"] is False
            and selection["default_model"] == "RA02_MASKED_MEAN_PAIR", "Selection pin or policy mismatch")
    result, result_sha = read_asset(candidate / "result.json")
    report, report_sha = read_asset(candidate / "validation-selected-evaluation.json")
    require(report_sha == evaluation_pin, "RA04 evaluation pin mismatch")
    require(report["dataset"] == SCOPE and result["status"] == "PASS" and result["test_used"] is False
            and result["checkpoint_roundtrip_exact"] is True,
            "RA04 checkpoint or evaluation scope mismatch")
    require(result["family"] == selection["family"] and result["seed"] == selection["export_seed"]
            and result["metadata"]["registry_sha256"] == selection["registry_sha256"], "Selected run mismatch")
    bundle = load_bundle(candidate / "engine", "validation-selected", source_type="PREDICTION",
                         expected_manifest_sha256=bundle_pin)
    ids = [row["sample_id"] for row in assets["samples.json"]["samples"]]
    require(ids == result["inference"]["validation"]["sample_ids"], "RA04 validation order mismatch")
    grouped = group_bundle(bundle, ids)
    model = bundle.manifest["model"]
    revision = f"ra04-{selection['family'].lower()}-s{selection['export_seed']}"
    checkpoint = candidate / "model.pt"
    require(checkpoint.resolve(strict=True) == checkpoint and 0 < checkpoint.stat().st_size <= 16 << 20,
            "Unexpected RA04 checkpoint asset")
    with checkpoint.open("rb") as stream:
        actual_checkpoint = hashlib.file_digest(stream, "sha256").hexdigest()
    require(model["revision"] == revision and model["checkpoint_sha256"] == result["checkpoint_sha256"]
            == actual_checkpoint, "RA04 checkpoint binding mismatch")
    reliability = report["reliability"]
    records = bundle.records
    presence = report["presence"]
    require(presence["n"] == len(ids) and reliability["proposal_count"] == len(records)
            and reliability["qualification"] == "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST"
            and 0 <= reliability["gate_caused_positive_fn"] <= presence["fn_positive"],
            "RA04 reliability evidence mismatch")
    selected = {"status": "AVAILABLE", "name": f"RetailAction RA-04 {selection['family']}", "revision": revision,
                "task": "EVENT_LOCALIZATION", "qualification": QUALIFICATION,
                "split": "validation", "sample_count": len(ids)}
    summary = product_summary(records, ids, "PREDICTION", scope_label=f"RetailAction validation · {len(ids)} samples",
                              wire_summary=summarize_bundle(bundle))
    overview = assets["overview.json"]
    overview["candidate_ra04"] = selected
    evaluations = overview["evaluation"]["models"]
    evaluations["candidate"]["presence"].update(presence_detail(legacy["presence"]))
    for name in ("masked_mean_pair", "rank0", "rank1"):
        evaluations[name]["presence"].update(presence_detail(evaluations[name]["presence"]))
    evaluations["candidate_ra04"] = {
        "protocol": report["protocol"],
        "presence": presence_detail(presence),
        "per_class": {action: report["clip_classification"]["per_class"][action] for action in CLASSES},
        "temporal": {"status": report["temporal"]["status"], "micro": report["temporal"].get("micro"),
                     "threshold": report["thresholds"]["temporal_iou"]},
        "point_error_by_view": {rank: report["point_error_by_view"][rank] for rank in RANKS},
        "gate": {"positive_false_negatives": reliability["gate_caused_positive_fn"],
                 "positive_clips": presence["positive_clips"], "operating_point": reliability["operating_point"]},
    }
    assets["events.json"]["models"]["candidate_ra04"] = {"model": selected, "events": dict(grouped), "summary": summary}
    manifest["inputs"]["ra04_candidate"] = {
        "baseline_product_manifest_sha256": baseline_pin, "result_sha256": result_sha,
        "evaluation_sha256": report_sha, "prediction_manifest_sha256": bundle.manifest_sha256,
        "checkpoint_sha256": actual_checkpoint, "selection_sha256": selection_sha,
        "qualification": QUALIFICATION,
    }
    return publish(output, assets, manifest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for path in ("baseline", "ra03-evaluation", "selection", "candidate", "out"):
        parser.add_argument(f"--{path}", required=True, type=Path)
    for pin in ("baseline", "selection", "evaluation", "bundle"):
        parser.add_argument(f"--{pin}-sha256", required=True)
    args = parser.parse_args()
    print(json.dumps({"status": "AVAILABLE", "product_manifest_sha256": build(
        args.baseline.absolute(), args.baseline_sha256, args.ra03_evaluation.absolute(), args.selection.absolute(),
        args.selection_sha256, args.candidate.absolute(), args.evaluation_sha256, args.bundle_sha256,
        args.out.absolute(),
    )}))


if __name__ == "__main__":
    main()
