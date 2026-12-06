"""Compute descriptive metrics with the full selected sample scope as denominator."""

from collections import Counter

from .bundle import VerifiedBundle
from .contract import CHANNELS, CLASSES, VERSION, asset_class, check_dataset, check_sample, require

SCOPE_LIMIT = "Describes only the selected RetailAction samples and evidence channel."
EVENT_LIMIT = "Each sample-local interaction is counted once across both ranks."
CLIP_LIMIT = "Clip class scores express model output for a sample without localizing interactions."
SCORE_LIMIT = "Scores are model outputs. Calibration and scientific accuracy are unverified."
BINS = (
    ("0_to_0_2", 0.0, 0.2),
    ("0_2_to_0_4", 0.2, 0.4),
    ("0_4_to_0_6", 0.4, 0.6),
    ("0_6_to_0_8", 0.6, 0.8),
    ("0_8_to_1_inclusive", 0.8, 1.0),
)


def summarize_bundle(bundle, *, dataset=None, sample_ids=None, source_type=None):
    """Summarize a verified bundle, or describe a requested absent channel."""
    if bundle is None:
        require(source_type in CHANNELS, "Missing channel requires requested source_type")
        check_dataset(dataset)
        sample_ids = list(sample_ids) if sample_ids is not None else []
        for sample_id in sample_ids:
            check_sample(sample_id)
        require(len(set(sample_ids)) == len(sample_ids), "Duplicate summary scope")
        coverage = {}
        model = None
        records = ()
    else:
        require(isinstance(bundle, VerifiedBundle), "Summary requires a verified event bundle")
        require(
            dataset is None and sample_ids is None and source_type is None,
            "Bundle already declares the summary scope",
        )
        manifest = bundle.manifest
        dataset, sample_ids = manifest["dataset"], manifest["sample_ids"]
        source_type, coverage = manifest["source_type"], manifest["coverage"]
        model, records = manifest["model"], bundle.records

    metrics = []
    sample_count = len(sample_ids)
    processed = sum(state == "PROCESSED" for state in coverage.values())
    complete = processed == sample_count
    clip_only = model is not None and model["output_capabilities"] == ["ACTION_CLASS"]

    def add(name, numerator, denominator, unit, limit, *, ratio=False, full_scope=False):
        if bundle is None:
            validity = "NO_CHANNEL"
        elif full_scope and not complete:
            validity = "INCOMPLETE_COVERAGE"
        elif denominator == 0:
            validity = "NO_DENOMINATOR"
        else:
            validity = "VALID"
        value = None
        if validity == "VALID":
            value = numerator / denominator if ratio else numerator
        metrics.append(
            {
                "name": name,
                "dataset": dataset,
                "sample_ids": sample_ids,
                "channel": source_type,
                "value": value,
                "numerator": numerator if validity == "VALID" else None,
                "denominator": denominator,
                "unit": unit,
                "validity": validity,
                "limitations": [SCOPE_LIMIT, limit],
            }
        )

    add("processed_sample_count", processed, sample_count, "sample", "Successful processing coverage.")
    add(
        "unavailable_sample_count", sample_count - processed, sample_count, "sample",
        "Unavailable samples are not treated as processed with an empty result.",
    )

    classes = Counter(record["action_class"] for record in records)
    if clip_only:
        for action in CLASSES:
            add(
                f"{action}_scored_sample_fraction", classes[action], sample_count, "fraction",
                CLIP_LIMIT, ratio=True, full_scope=True,
            )
    elif bundle is not None or source_type != "PREDICTION":
        per_sample = Counter(record["sample_id"] for record in records)
        positive = len(per_sample)
        multi = sum(count > 1 for count in per_sample.values())
        add("interaction_count", len(records), sample_count, "event", EVENT_LIMIT, full_scope=True)
        for action in CLASSES:
            add(
                f"{action}_share", classes[action], len(records), "fraction",
                EVENT_LIMIT, ratio=True, full_scope=True,
            )
        for name, count in (
            ("positive_sample_fraction", positive),
            ("no_event_sample_fraction", sample_count - positive),
            ("multi_event_sample_fraction", multi),
        ):
            add(
                name, count, sample_count, "fraction",
                "Curated clip fraction within the selected scope.", ratio=True, full_scope=True,
            )

    if source_type == "PREDICTION":
        for action in CLASSES:
            scores = [record["confidence"] for record in records if record["action_class"] == action]
            add(f"{action}_confidence_count", len(scores), sample_count, "class_score", SCORE_LIMIT, full_scope=True)
            for name, low, high in BINS:
                count = sum(low <= score < high or score == high == 1.0 for score in scores)
                add(
                    f"{action}_confidence_{name}_fraction", count, len(scores), "fraction",
                    SCORE_LIMIT, ratio=True, full_scope=True,
                )

    return {
        "record_type": "RETAIL_EVENT_SUMMARY",
        "schema_version": VERSION,
        "source_type": "DERIVED_ANALYTICS",
        "status": "AVAILABLE" if bundle is not None and (processed or not sample_count) else "NOT_AVAILABLE",
        "asset_class": asset_class(source_type),
        "metrics": metrics,
        "manifest_sha256": None if bundle is None else bundle.manifest_sha256,
    }
