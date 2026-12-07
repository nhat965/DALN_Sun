"""Read-only historical preservation and validation error audit."""

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

from packages.retailaction_events import load_bundle
from packages.retailaction_research_evaluation import distribution, divide, evaluate_research
from packages.retailaction_research_evaluation.baseline import (
    RA01_SEAL,
    RA02_SEAL,
    check,
    read,
    sha,
    verify_seal,
)
from packages.retailaction_source import RetailActionSource

from . import compare_matches, key, score_bundle, span_group

RA03_SEAL = "6dabefaaff2be89df0d48527ababc881dc453c72cc025cb5be7c4c8dd39ca551"
RANKS = ("rank0", "rank1")
LABELS = ("take", "put", "touch")


def _index(events):
    result = defaultdict(list)
    for row in events:
        result[row["sample_id"]].append(row)
    return result


def _classes(rows):
    return {row["action_class"] for row in rows}


def model_profile(bundle, annotation, ids):
    metrics = score_bundle(bundle, annotation)
    research = evaluate_research(bundle, annotation)
    preds, truth = _index(bundle.records), _index(annotation.records)
    deltas = [len(preds[id_]) - len(truth[id_]) for id_ in ids]
    count_bias = {
        "signed_sum": sum(deltas),
        "signed_per_clip": distribution(deltas),
        "absolute_per_clip": distribution([abs(item) for item in deltas]),
        "overcount_clips": sum(item > 0 for item in deltas),
        "undercount_clips": sum(item < 0 for item in deltas),
        "exact_count_clips": deltas.count(0),
    }
    return {
        "model": bundle.manifest["model"],
        "manifest_sha256": bundle.manifest_sha256,
        "proposals": len(bundle.records),
        "proposal_class_counts": dict(Counter(row["action_class"] for row in bundle.records)),
        "presence": {
            **research["presence"],
            "false_positive_rate": divide(
                metrics["presence"]["fp"], metrics["presence"]["negative_clips"]
            ),
        },
        "clip_classification": metrics["clip_classification"],
        "temporal": research["temporal"],
        "temporal_error_counts_by_class": research["temporal_error_counts_by_class"],
        "temporal_annotation_groups": research["temporal_annotation_groups"],
        "boundaries": research["temporal_boundaries_by_class"],
        "contact": research["contact_normalized_by_class_and_view"],
        "confidence": {
            "all": distribution([row["confidence"] for row in bundle.records]),
            "no_action": distribution(
                [row["confidence"] for row in bundle.records if not truth[row["sample_id"]]]
            ),
        },
        "events_on_no_action": sum(len(preds[id_]) for id_ in ids if not truth[id_]),
        "event_count_bias": count_bias,
    }, metrics["temporal"]["matches"]


def review_strata(ids, truth, preds, matches, views, rank0, rank1):
    output = defaultdict(set)
    matched_ids = {(row["sample_id"], row["annotation_id"]) for row in matches}
    for id_ in ids:
        classes, guess = _classes(truth[id_]), _classes(preds[id_])
        if not classes:
            output["no_action"].add(id_)
            output["false_positive_no_action" if guess else "true_negative"].add(id_)
        if classes and not guess:
            output["false_negative_presence"].add(id_)
        if classes & {"put", "touch"}:
            output["rare_class"].add(id_)
        for label in ("take", "put"):
            if label in guess - classes:
                output[f"{label}_false_positive"].add(id_)
        if "touch" in classes - guess:
            output["touch_false_negative"].add(id_)
        if len(truth[id_]) > 1:
            output["multi_event"].add(id_)
        if _classes(rank0[id_]) != _classes(rank1[id_]):
            output["cross_view_class_disagreement"].add(id_)
        if any(
            view["timestamp_status"] != "count_match" or view["pose_status"] != "present"
            for view in views[id_].values()
        ):
            output["missing_metadata"].add(id_)
        if any(span_group(row) == "very_short" for row in truth[id_]):
            output["very_short"].add(id_)
        if any(
            span_group(row) == "very_short" and key(row) not in matched_ids for row in truth[id_]
        ):
            output["missed_very_short"].add(id_)
    for row in matches:
        output["temporal_true_positive"].add(row["sample_id"])
        if any(distance >= 0.25 for distance in row["rank_distances"].values()):
            output["contact_error_at_least_0.25"].add(row["sample_id"])
    return output


def _sample_video_notes(source, ids, scratch):
    import cv2

    from scripts.run_retailaction_baseline import decode_features

    # Decode the entire verified selected pair to inspect actual preserved video. Contact sheets
    # are built separately for human-observable pixel review, with no source footage published.
    result = {}
    cv2.setNumThreads(1)
    for id_ in ids:
        views = source.inspect_sample("validation", id_)
        clips = source.read_pair("validation", id_)
        pairs = {}
        for rank in RANKS:
            _, selected, count = decode_features(clips[rank], scratch)
            item = views["views"][rank]
            check(count == item["frames"], "Decoded clip does not match source count")
            pairs[rank] = {
                "verified_video_sha256": item["video_sha256"],
                "decoded_frames": count,
                "review_frame_indices": selected,
                "timestamp_status": item["frame_timestamps_status"],
                "pose_status": item["poses_status"],
            }
        result[id_] = pairs
    return result


def audit(canonical, data_root, output):
    report_root = canonical / "reports/generated"
    first, second, third = [report_root / f"ra-0{i}-retailaction" for i in range(1, 4)]
    seals = {
        str(i): verify_seal(root, digest, count)
        for i, root, digest, count in [
            (1, first, RA01_SEAL, 156),
            (2, second, RA02_SEAL, 214),
            (3, third, RA03_SEAL, 497),
        ]
    }
    base_run = second / "cpu-baseline-v1"
    b_run = third / "TRAINING_RESULTS/b-s1-s1702-masked-mean-pair"
    base_file = read(base_run / "TRAINING_RESULTS.json")["models"]["masked_mean_pair"]
    b_file = read(b_run / "result.json")
    check(
        sha(base_run / base_file["checkpoint"]) == base_file["model"]["checkpoint_sha256"],
        "RA-02 checkpoint differs",
    )
    check(
        sha(b_run / "head.pt") == b_file["checkpoint_sha256"] and not b_file["test_used"],
        "B1702 checkpoint differs",
    )
    truth = load_bundle(
        base_run / "engine",
        "annotations-validation",
        source_type="ANNOTATION",
        expected_manifest_sha256=read(third / "BASELINE_REPRODUCTION.json")[
            "annotation_manifest_sha256"
        ],
    )
    left = load_bundle(
        base_run / "engine",
        "masked_mean_pair-validation",
        source_type="PREDICTION",
        expected_manifest_sha256=base_file["bundle_manifest_sha256"],
    )
    right = load_bundle(
        b_run / "engine",
        "validation",
        source_type="PREDICTION",
        expected_manifest_sha256=b_file["evaluations"]["validation"]["manifest_sha256"],
    )
    base_file = read(base_run / "TRAINING_RESULTS.json")["models"]
    rank_models = [
        load_bundle(
            base_run / "engine",
            rank + "-validation",
            source_type="PREDICTION",
            expected_manifest_sha256=base_file[rank]["bundle_manifest_sha256"],
        )
        for rank in RANKS
    ]
    rank_b_models = []
    for rank in RANKS:
        run = third / f"TRAINING_RESULTS/b-s1-s1702-{rank}"
        expected = read(run / "result.json")["evaluations"]["validation"]["manifest_sha256"]
        rank_b_models.append(
            load_bundle(
                run / "engine",
                "validation",
                source_type="PREDICTION",
                expected_manifest_sha256=expected,
            )
        )
    ids = truth.manifest["sample_ids"]
    check(len(ids) == 1277, "Baseline validation cohort changed")
    views = {
        row["sample_id"]: row["views"]
        for row in read(base_run / "validation_samples.json")["samples"]
    }
    analysis, review = {}, {}
    for model, prediction, rank_bundles in [
        ("RA02_paired", left, rank_models),
        ("RA03_B1702_paired", right, rank_b_models),
    ]:
        for rank_bundle in rank_bundles:
            score_bundle(rank_bundle, truth)
        profile, matches = model_profile(prediction, truth, ids)
        rank_index = [_index(bundle.records) for bundle in rank_bundles]
        strata = review_strata(
            ids, _index(truth.records), _index(prediction.records), matches, views, *rank_index
        )
        profile["review_stratum_clip_counts"] = {
            name: len(ids) for name, ids in sorted(strata.items())
        }
        profile["rank0_rank1_presence_disagreement"] = sum(
            bool(rank_index[0][id_]) != bool(rank_index[1][id_]) for id_ in ids
        )
        analysis[model] = profile
        review[model] = {
            name: min(
                pool, key=lambda id_: hashlib.sha256(f"RA04|{model}|{name}|{id_}".encode()).digest()
            )
            for name, pool in sorted(strata.items())
        }
    selected = sorted({id_ for strata in review.values() for id_ in strata.values()})
    source = RetailActionSource(
        data_root,
        second / "data/retailaction.sqlite3",
        first / "VERIFIED_ARCHIVE_MANIFEST.json",
        first / "EVIDENCE/sample_index.jsonl",
    )
    check(source.revision == truth.manifest["dataset"]["revision"], "Source revision differs")
    from tempfile import TemporaryDirectory

    with TemporaryDirectory(prefix="ra04-review-") as scratch:
        clip_receipts = _sample_video_notes(source, selected, Path(scratch))
    analysis["scope"] = truth.manifest["dataset"]
    analysis["annotation_events"] = len(truth.records)
    analysis["validation_clips"] = len(ids)
    analysis["metadata"] = {
        rank: {
            field: dict(Counter(item[rank][field] for item in views.values()))
            for field in ("pose_status", "timestamp_status")
        }
        for rank in RANKS
    }
    analysis["common_contact_comparison"] = compare_matches(left, right, truth)
    analysis["status"] = "PASS"
    analysis["asset_class"] = "real"
    analysis["test_used"] = False
    analysis["seals"] = seals
    analysis["dataset_index_sha256"] = sha(second / "data/retailaction.sqlite3")
    analysis["checkpoint_selection"] = {
        "RA02": left.manifest["model"]["checkpoint_sha256"],
        "B1702_only": right.manifest["model"]["checkpoint_sha256"],
    }
    analysis["review_candidate_clips"] = len(selected)
    for name, payload in [
        ("ERROR_ANALYSIS.json", analysis),
        (
            "ERROR_REVIEW_MANIFEST.json",
            {
                "asset_class": "real",
                "protocol": "ra04-review-v1",
                "scope": analysis["scope"],
                "test_used": False,
                "selection_rule": "Min SHA256 of UTF-8 RA04|model|stratum|original sample ID, one per nonempty model stratum",
                "selected_by_model_and_stratum": review,
                "unique_sample_count": len(selected),
                "clips_verified_and_decoded": clip_receipts,
            },
        ),
    ]:
        with (output / name).open("x", encoding="utf-8") as stream:
            json.dump(payload, stream, ensure_ascii=False, indent=2, allow_nan=False)
            stream.write("\n")
    print(f"Audited {len(ids)} clips, verified video decode on {len(selected)} review clips")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canonical", required=True, type=Path)
    parser.add_argument("--data-root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    output = args.output.resolve(strict=True)
    canonical = args.canonical.resolve(strict=True)
    historical = [canonical / "reports/generated" / f"ra-0{i}-retailaction" for i in range(1, 4)]
    check(
        not any(output.is_relative_to(path) for path in [*historical, args.data_root.resolve()]),
        "Historical output cannot be modified",
    )
    if any(
        (output / name).exists() for name in ("ERROR_ANALYSIS.json", "ERROR_REVIEW_MANIFEST.json")
    ):
        parser.error("Use a fresh report path")
    audit(canonical, args.data_root.resolve(strict=True), output)


if __name__ == "__main__":
    main()
