"""Add one selected development candidate to a verified immutable RA-02 product."""

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from packages.retailaction_events import load_bundle, summarize_bundle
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

BASE_ASSETS = {"overview.json", "samples.json", "events.json", "media.json"}
QUALIFICATION = "BEST_OBSERVED_DEVELOPMENT_CANDIDATE"


def read_baseline(root, pin):
    manifest, actual = read_asset(root / "manifest.json")
    require(actual == pin and manifest["dataset"] == SCOPE and manifest["schema_version"] == "1.0.0"
            and set(manifest["assets"]) == BASE_ASSETS, "Baseline product pin or scope mismatch")
    require({item.name for item in root.iterdir()} == BASE_ASSETS | {"manifest.json"}, "Unexpected baseline assets")
    assets = {}
    for name in BASE_ASSETS:
        asset, digest = read_asset(root / name)
        descriptor = manifest["assets"][name]
        require(digest == descriptor["sha256"] and (root / name).stat().st_size == descriptor["bytes"],
                "Baseline product asset integrity mismatch")
        assets[name] = asset
    return manifest, assets


def metrics(row):
    return {key: row[key] for key in ("precision", "recall", "f1", "support")}


def detail(report, count, *, candidate=False):
    require(report["dataset"] == SCOPE and report["presence"]["n"] == count
            and (not candidate or report["qualification"] == "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST"),
            "Candidate evaluation is outside development validation")
    per_class = report["clip_classification"]["per_class"]
    temporal = report["temporal"]
    points = report["point_error_by_view"]
    return {
        "protocol": report["protocol"],
        "presence": metrics(report["presence"]),
        "per_class": {action: metrics(per_class[action]) for action in CLASSES},
        "temporal": {"status": temporal["status"], "micro": temporal.get("micro"),
                     "threshold": report["thresholds"]["temporal_iou"]},
        "point_error_by_view": {
            rank: {key: points[rank].get(key) for key in ("status", "mean", "median", "support", "temporal_match_count")}
            for rank in RANKS
        },
    }


def build(baseline, pin, baseline_evaluation, run, eval_pin, output):
    manifest, assets = read_baseline(baseline, pin)
    original_evaluation, original_sha = read_asset(baseline_evaluation)
    require(original_sha == manifest["inputs"]["evaluation_sha256"] and original_evaluation["official_benchmark"] is False,
            "Baseline evaluation pin mismatch")
    result, result_sha = read_asset(run / "result.json")
    report, report_sha = read_asset(run / "validation-evaluation.json")
    require(report_sha == eval_pin and result["status"] == "PASS" and result["candidate"] in ("A", "B", "C")
            and result["test_used"] is False and result["save_load_exact"] is True,
            "Selected candidate run provenance mismatch")
    validation = result["evaluations"]["validation"]
    bundle = load_bundle(run / "engine", "validation", source_type="PREDICTION",
                         expected_manifest_sha256=validation["manifest_sha256"])
    ids = [sample["sample_id"] for sample in assets["samples.json"]["samples"]]
    require(len(ids) == manifest["sample_count"] == validation["sample_count"], "Candidate cohort size mismatch")
    grouped = group_bundle(bundle, ids)
    model = bundle.manifest["model"]
    require(model["checkpoint_sha256"] == result["checkpoint_sha256"]
            and model["revision"] == "ra03-" + run.name, "Candidate model binding mismatch")
    checkpoint_path = run / "head.pt"
    require(checkpoint_path.resolve(strict=True) == checkpoint_path and checkpoint_path.is_file()
            and 0 < checkpoint_path.stat().st_size <= 16 << 20, "Invalid candidate checkpoint file")
    with checkpoint_path.open("rb") as checkpoint:
        require(hashlib.file_digest(checkpoint, "sha256").hexdigest() == model["checkpoint_sha256"],
                "Candidate checkpoint checksum mismatch")
    records = bundle.records
    require(len(records) == validation["event_count"] and report["presence"]["f1"] == validation["presence_f1"]
            and report["clip_classification"]["macro"]["f1"] == validation["macro_f1"]
            and report["temporal"]["micro"]["f1"] == validation["temporal_f1"],
            "Candidate evaluation does not match run summary")
    candidate = {
        "status": "AVAILABLE", "name": "RetailAction RA-03 " + result["candidate"],
        "revision": model["revision"], "task": "EVENT_LOCALIZATION",
        "qualification": QUALIFICATION, "split": "validation", "sample_count": len(ids),
    }
    summary = product_summary(records, ids, "PREDICTION", scope_label=f"RetailAction validation · {len(ids)} samples",
                              wire_summary=summarize_bundle(bundle))
    assets["events.json"]["models"]["candidate"] = {"events": dict(grouped), "model": candidate, "summary": summary}
    overview = assets["overview.json"]
    overview["candidate"] = candidate
    overview["evaluation"]["models"]["candidate"] = detail(report, len(ids), candidate=True)
    for name, existing in overview["evaluation"]["models"].items():
        if name in original_evaluation["models"]:
            original = detail(original_evaluation["models"][name], len(ids))
            existing.update({key: original[key] for key in ("temporal", "point_error_by_view")})
    manifest["inputs"]["ra03_candidate"] = {
        "baseline_product_manifest_sha256": pin,
        "result_sha256": result_sha,
        "evaluation_sha256": report_sha,
        "prediction_manifest_sha256": bundle.manifest_sha256,
        "checkpoint_sha256": model["checkpoint_sha256"],
        "qualification": QUALIFICATION,
    }
    return publish(output, assets, manifest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("baseline", "baseline-evaluation", "candidate-run", "out"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--baseline-sha256", required=True)
    parser.add_argument("--candidate-evaluation-sha256", required=True)
    args = parser.parse_args()
    digest = build(args.baseline.absolute(), args.baseline_sha256, args.baseline_evaluation.absolute(), args.candidate_run.absolute(),
                   args.candidate_evaluation_sha256, args.out.absolute())
    print(json.dumps({"status": "AVAILABLE", "product_manifest_sha256": digest}))


if __name__ == "__main__":
    main()
