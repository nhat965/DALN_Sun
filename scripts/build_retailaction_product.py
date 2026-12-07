"""Export a bounded, immutable product snapshot from verified RetailAction run evidence."""

import argparse
import hashlib
import json
import shutil
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from packages.retailaction_events import load_bundle, summarize_bundle
from packages.retailaction_events.contract import (
    CLASSES,
    REVISION,
    check_sample,
    check_sha,
    read_json,
    require,
)

RA01 = ROOT / "reports/generated/ra-01-retailaction"
MODELS = ("rank0", "rank1", "masked_mean_pair")
RANKS = ("rank0", "rank1")
SCOPE = {"id": "RetailAction", "revision": REVISION, "split": "validation"}
MAX_PRODUCT_BYTES = 16 << 20
MODEL_NAME = "Fixed RGB-grid and motion encoder with a learned five-query MLP head"
LIMITS = [
    "Research clips represent sample-local paired views.",
    "Temporal bounds use source-normalized units. Physical duration and clock alignment are unresolved.",
    "No store, SKU, shopper, calibrated world position or storewide activity is available.",
    "Validation metrics are internal experimental results. Prediction scores are uncalibrated.",
]


def read_asset(path, limit=MAX_PRODUCT_BYTES):
    require(path.resolve(strict=True) == path.absolute() and path.is_file() and not path.is_symlink(),
            f"Invalid input file: {path.name}")
    require(path.stat().st_size <= limit, f"Oversized input file: {path.name}")
    data = path.read_bytes()
    require(len(data) <= limit, f"Oversized input file: {path.name}")
    return read_json(data), hashlib.sha256(data).hexdigest()


def overview_counts(inventory):
    require(inventory["asset_class"] == "real" and inventory["revision"] == REVISION,
            "Inventory belongs to another dataset")
    splits = inventory["splits"]
    require(set(splits) == {"train", "validation", "test"}, "Unexpected inventory splits")
    classes = {action: sum(row["classes"][action] for row in splits.values()) for action in CLASSES}
    totals = {key: row["samples"] for key, row in splits.items()}
    totals.update(videos=sum(row["videos"] for row in splits.values()), events=sum(classes.values()), classes=classes)
    quality = {
        "null_timestamp_views": sum(row["missing_frame_timestamp_views"] for row in splits.values()),
        "frame_timestamp_mismatch_views": sum(row["frame_count_mismatches"] for row in splits.values()),
        "over32_frame_views": sum(
            count for row in splits.values() for signature, count in row["video_formats"].items()
            if json.loads(signature)["frames"] > 32
        ),
    }
    return totals, quality


def product_summary(records, sample_ids, source_channel, *, scope_label, wire_summary=None):
    counts = Counter(row["action_class"] for row in records)
    per_sample = Counter(row["sample_id"] for row in records)
    scores = [row["confidence"] for row in records] if source_channel == "PREDICTION" else []
    return {
        "status": "AVAILABLE",
        "source_channel": source_channel,
        "sample_count": len(sample_ids),
        "event_count": len(records),
        "class_counts": {key: counts[key] for key in CLASSES},
        "positive_samples": len(per_sample),
        "no_event_samples": len(sample_ids) - len(per_sample),
        "multi_event_samples": sum(value > 1 for value in per_sample.values()),
        "class_share": {key: counts[key] / len(records) if records else None for key in CLASSES},
        "confidence": None if not scores else {
            "count": len(scores), "min": min(scores), "max": max(scores), "mean": sum(scores) / len(scores),
        },
        "scope_label": scope_label,
        "limitations": LIMITS,
        **({"metrics": wire_summary["metrics"]} if wire_summary is not None else {}),
    }


def model_metadata(model):
    return {"status": "AVAILABLE", "name": MODEL_NAME, "revision": model["revision"]}


def group_bundle(bundle, sample_ids):
    manifest = bundle.manifest
    require(manifest["dataset"] == SCOPE and set(manifest["sample_ids"]) == set(sample_ids),
            "Bundle scope does not match full declared validation")
    require(all(state == "PROCESSED" for state in manifest["coverage"].values()),
            "Incomplete bundle coverage")
    records = defaultdict(list)
    for row in bundle.records:
        require(row["task"] == "EVENT_LOCALIZATION", "Product currently consumes localized events")
        records[row["sample_id"]].append(row)
    return records


def media_inventory(index, samples, annotation_lineage):
    require(index.resolve(strict=True) == index.absolute() and index.is_file(), "Invalid source index path")
    index_hash = hashlib.sha256()
    media = {}
    ids = set(samples)
    with index.open("rb") as stream:
        for line in stream:
            index_hash.update(line)
            entry = read_json(line)
            if entry["split"] != "validation" or entry["sample_id"] not in ids:
                continue
            sid = entry["sample_id"]
            require(entry["asset_class"] == "real" and sid not in media, "Invalid validation media lineage")
            require(entry["metadata_sha256"] == annotation_lineage[sid]["metadata_sha256"]
                    and entry["metadata_path"] == annotation_lineage[sid]["member_path"],
                    "Media and annotation source membership differ")
            pair = {}
            for rank in RANKS:
                view = entry["views"][rank]
                check_sha(view["sha256"])
                require(view["path"] == f"validation/{sid}/{rank}_video.mp4"
                        and view["frames"] == samples[sid]["views"][rank]["frames"]
                        and type(view["bytes"]) is int and 0 < view["bytes"] <= 32 << 20,
                        "Invalid validation media record")
                pair[rank] = {"sha256": view["sha256"], "bytes": view["bytes"]}
            media[sid] = pair
    require(set(media) == ids, "Missing validation media")
    return media, index_hash.hexdigest()


def evaluation_projection(report, samples, action_event_support):
    require(report["official_benchmark"] is False and set(report["models"]) == set(MODELS),
            "Evaluation must be a full internal comparison")

    support = {
        "validation_clips": len(samples),
        "negative_clips": sum(row["event_count"] == 0 for row in samples.values()),
        "action_event_support": action_event_support,
        "action_clip_support": {
            action: sum(action in row["classes"] for row in samples.values())
            for action in CLASSES
        },
    }
    support["positive_clips"] = support["validation_clips"] - support["negative_clips"]

    def metrics(row):
        fields = ("precision", "recall", "f1")
        counts = ("support", "tp", "fp", "fn", "tn")
        result = {field: row[field] for field in (*fields, *counts)}
        require(all(result[field] is None or type(result[field]) in (int, float)
                    and 0 <= result[field] <= 1 for field in fields), "Malformed evaluation metric")
        require(all(type(result[field]) is int and result[field] >= 0 for field in counts)
                and result["support"] == result["tp"] + result["fn"]
                and sum(result[key] for key in ("tp", "fp", "fn", "tn")) == len(samples),
                "Malformed evaluation confusion counts")
        return result

    def presence(row):
        parsed = metrics(row)
        require(row["status"] == "EVALUATED" and row["n"] == len(samples)
                and row["positive_clips"] == support["positive_clips"]
                and row["negative_clips"] == support["negative_clips"]
                and row["fp_negative"] == parsed["fp"] and row["fn_positive"] == parsed["fn"],
                "Presence metrics differ from annotation cohort")
        return {
            **row,
            "false_positives_no_action": row["fp_negative"],
            "false_negatives_positive": row["fn_positive"],
        }

    models = {}
    for mode in MODELS:
        result = report["models"][mode]
        require(result["dataset"] == SCOPE, "Incompatible evaluation scope")
        clip_classification = result["clip_classification"]
        require(clip_classification["status"] == "EVALUATED" and clip_classification["n"] == len(samples),
                "Incompatible clip-classification cohort")
        per_class = {action: metrics(clip_classification["per_class"][action]) for action in CLASSES}
        require(all(per_class[action]["support"] == support["action_clip_support"][action] for action in CLASSES),
                "Clip-class support differs from annotation cohort")
        models[mode] = {"presence": presence(result["presence"]), "per_class": per_class}
    reference = report["B0"]["always_event_clip_reference"]
    require(report["B0"]["dataset"] == SCOPE and reference["kind"] == "ALWAYS_EVENT_CLIP_REFERENCE"
            and reference["input"] == "EVALUATION_CLIP_IDS_ONLY", "Incompatible clip-presence reference")
    presence(reference["presence"])
    require(reference["presence"]["fp_negative"] == support["negative_clips"]
            and reference["presence"]["fn_positive"] == 0, "Unexpected always-event reference results")
    comparison = report["paired_comparison"]
    require(set(comparison) == {"rank0", "rank1"}, "Missing paired comparison")
    for item in comparison.values():
        interval = item["percentile_95"]
        delta = item["delta_pair_minus_single"]
        require(len(interval) == 2 and -1 <= interval[0] <= interval[1] <= 1
                and -1 <= delta <= 1 and type(item["replicates"]) is int and item["replicates"] > 0
                and item["unit"] == "clip presence F1", "Malformed paired comparison")
    return {
        "protocol": report["protocol"], "official_benchmark": False, "models": models,
        "reference": {"kind": reference["kind"], "presence": reference["presence"],
                      "note": "Nonlearned reference, not production AI"},
        "support": support,
        "paired_comparison": comparison,
    }


def build(run_root, inventory_path, evidence_index, output):
    analysis, inventory_sha = read_asset(inventory_path)
    total, quality = overview_counts(analysis)
    samples_file, samples_sha = read_asset(run_root / "validation_samples.json")
    prediction_manifest, predict_sha = read_asset(run_root / "PREDICTION_MANIFEST.json")
    training, training_sha = read_asset(run_root / "TRAINING_RESULTS.json")
    evaluation, evaluate_sha = read_asset(run_root / "EVALUATION_RESULTS.json")
    require(training["status"] == "PASS_LIMITED_BASELINE" and training["test_used"] is False
            and training["external_weights"] is None, "Incompatible training provenance")
    require(prediction_manifest["dataset"] == SCOPE and prediction_manifest["test_used"] is False
            and prediction_manifest["asset_class"] == "real"
            and prediction_manifest["source_type"] == "PREDICTION"
            and set(prediction_manifest["models"]) == set(MODELS)
            and set(training["models"]) == set(MODELS), "Incompatible prediction provenance")
    samples = {}
    for original in samples_file["samples"]:
        sid = original["sample_id"]
        check_sample(sid)
        require(original["split"] == "validation" and sid not in samples, "Duplicate or foreign sample")
        views = {}
        for rank in RANKS:
            source = original["views"][rank]
            require(type(source["frames"]) is int and 0 < source["frames"] <= 10000
                    and all(isinstance(source[field], str) for field in ("timestamp_status", "pose_status")),
                    "Malformed view resume")
            views[rank] = {field: source[field] for field in ("frames", "timestamp_status", "pose_status")}
        samples[sid] = {"sample_id": sid, "split": "validation", "views": views}
    ids = list(samples)
    require(len(ids) == total["validation"] and len(ids) == len(prediction_manifest["sample_ids"])
            and set(ids) == set(prediction_manifest["sample_ids"])
            and 0 < len(ids) <= 2000, "Incompatible validation sample scope")
    bundle_root = run_root / "engine"
    annotation = load_bundle(bundle_root, "annotations-validation", source_type="ANNOTATION")
    require(annotation is not None, "Missing source annotation bundle")
    grouped_annotations = group_bundle(annotation, ids)
    media, media_index_sha = media_inventory(evidence_index, samples, annotation.manifest["annotation_lineage"])
    for sid, sample in samples.items():
        labeled = grouped_annotations[sid]
        sample.update(classes=sorted({row["action_class"] for row in labeled}), event_count=len(labeled))
    require(dict(Counter(row["action_class"] for row in annotation.records))
            == analysis["splits"]["validation"]["classes"], "Validation annotations differ from audited counts")
    for original in samples_file["samples"]:
        row = samples[original["sample_id"]]
        require(row["event_count"] == original["event_count"]
                and set(row["classes"]) == set(original["classes"]), "Sample label summary mismatch")
    scope_label = f"RetailAction validation · {len(ids)} samples"
    annotation_summary = product_summary(annotation.records, ids, "ANNOTATION", scope_label=scope_label,
                                         wire_summary=summarize_bundle(annotation))
    model_outputs = {}
    model_manifests = {}
    for mode in MODELS:
        model = prediction_manifest["models"][mode]
        run = training["models"][mode]
        require(run["model"] == model and run["validation_samples"] == len(ids), "Run model lineage mismatch")
        bundle = load_bundle(bundle_root, f"{mode}-validation", source_type="PREDICTION",
                             expected_manifest_sha256=run["bundle_manifest_sha256"])
        require(bundle.manifest["model"] == model, "Prediction bundle model lineage mismatch")
        grouped = group_bundle(bundle, ids)
        summary = product_summary(bundle.records, ids, "PREDICTION", scope_label=scope_label,
                                  wire_summary=summarize_bundle(bundle))
        model_outputs[mode] = {"model": model_metadata(model), "summary": summary, "events": dict(grouped)}
        model_manifests[mode] = bundle.manifest_sha256
    default = model_outputs["masked_mean_pair"]
    evaluation_summary = evaluation_projection(evaluation, samples, annotation_summary["class_counts"])
    overview = {
        "status": "AVAILABLE", "dataset": {"id": "RetailAction", "revision": REVISION, "asset_class": "real"},
        "counts": total, "quality": quality, "limitations": LIMITS, "model": default["model"],
        "analytics": {"annotation": annotation_summary, "prediction": default["summary"]},
        "evaluation": evaluation_summary,
    }
    assets = {
        "overview.json": overview,
        "samples.json": {"samples": list(samples.values())},
        "events.json": {"annotation": dict(grouped_annotations), "models": model_outputs},
        "media.json": {"samples": media},
    }
    manifest = {
        "schema_version": "1.0.0", "asset_class": "real", "dataset": SCOPE, "sample_count": len(ids),
        "inputs": {"inventory_sha256": inventory_sha, "evidence_index_sha256": media_index_sha,
                   "validation_samples_sha256": samples_sha, "training_sha256": training_sha,
                   "evaluation_sha256": evaluate_sha, "prediction_manifest_sha256": predict_sha,
                   "annotation_bundle_manifest_sha256": annotation.manifest_sha256,
                   "prediction_bundle_manifest_sha256": model_manifests},
        "assets": {},
    }
    return publish(output, assets, manifest)


def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
            + "\n").encode("utf-8")


def publish(output, assets, manifest):
    require(not output.exists() and not output.is_symlink(), "New product output required")
    output.parent.mkdir(parents=True, exist_ok=True)
    require(output.parent.resolve() == output.parent.absolute(), "Linked product output parent")
    lock = output.parent / f".{output.name.lower()}.publish"
    lock.mkdir()
    try:
        stage = Path(tempfile.mkdtemp(prefix=".product-", dir=output.parent))
        try:
            total = 0
            for name, asset in assets.items():
                data = encode(asset)
                total += len(data)
                require(total <= MAX_PRODUCT_BYTES, "Product export exceeds byte budget")
                with (stage / name).open("xb") as file:
                    file.write(data)
                manifest["assets"][name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
            content = encode(manifest)
            with (stage / "manifest.json").open("xb") as file:
                file.write(content)
            require(not output.exists() and not output.is_symlink(), "New product output required")
            stage.rename(output)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    finally:
        lock.rmdir()
    return hashlib.sha256(content).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-root", type=Path, required=True)
    parser.add_argument("--inventory", type=Path, default=RA01 / "RETAILACTION_INVENTORY.json")
    parser.add_argument("--evidence-index", type=Path, default=RA01 / "EVIDENCE/sample_index.jsonl")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    sha = build(args.run_root.absolute(), args.inventory.absolute(), args.evidence_index.absolute(),
                args.out.absolute())
    print(json.dumps({"status": "AVAILABLE", "product_manifest_sha256": sha}))


if __name__ == "__main__":
    main()
