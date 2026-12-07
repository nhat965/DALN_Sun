"""Synthetic fixtures for the RetailAction event and summary contracts."""

import hashlib
import json
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from packages.retailaction_events import (
    annotation_events,
    load_bundle,
    publish_bundle,
    query_bundle,
    summarize_bundle,
    validate_event,
)
from packages.retailaction_events.contract import ARCHIVES, COORDINATE, REVISION, TEMPORAL

DATASET = {"id": "RetailAction", "revision": REVISION, "split": "validation"}
IDS = ["000001", "000002", "000003"]


def fixture(sample_id=IDS[0], event_id="e-0", action="take"):
    return {
        "record_type": "RETAIL_EVENT",
        "schema_version": "1.0.0",
        "source_type": "SIMULATION",
        "asset_class": "synthetic",
        "dataset": DATASET.copy(),
        "sample_id": sample_id,
        "event_id": event_id,
        "action_class": action,
        "task": "EVENT_LOCALIZATION",
        "temporal": {**TEMPORAL, "state": "AVAILABLE", "start": 0.2, "end": 0.5},
        "contacts": {
            "rank0": {"state": "AVAILABLE", "x": 0.4, "y": 0.9},
            "rank1": {"state": "AVAILABLE", "x": 0.6, "y": 0.3},
        },
        "coordinate_convention": COORDINATE,
        "annotation": None,
        "confidence": None,
        "model": None,
    }


def prediction(sample_id=IDS[0], event_id="p-0", action="take", clip_only=True):
    # Hypothetical wire record exercises the prediction validator without running a model.
    item = fixture(sample_id, event_id, action)
    item.update({
        "source_type": "PREDICTION",
        "asset_class": "real",
        "confidence": 0.8,
        "model": {
            "revision": "fixture-only",
            "checkpoint_sha256": "e" * 64,
            "preprocess_sha256": "f" * 64,
            "output_capabilities": ["ACTION_CLASS"],
        },
    })
    if clip_only:
        item["task"] = "CLIP_CLASSIFICATION"
        item["temporal"].update({"state": "NOT_PREDICTED", "start": None, "end": None})
        item["contacts"] = {
            rank: {"state": "NOT_PREDICTED", "x": None, "y": None}
            for rank in item["contacts"]
        }
    else:
        item["model"]["output_capabilities"].extend(["TEMPORAL_INTERVAL", "CONTACT_POINTS"])
        item["contacts"]["rank1"] = {"state": "NOT_PREDICTED", "x": None, "y": None}
    return item


def metadata(actions, sample_id=IDS[0]):
    # Synthetic source bytes exercise the adapter in memory, not a publisher artifact.
    data = json.dumps({"content": {"labels": {"action": actions}}}).encode()
    lineage = {
        "metadata_sha256": hashlib.sha256(data).hexdigest(),
        "archive_sha256": ARCHIVES["validation"],
        "member_path": f"validation/{sample_id}/metadata.json",
    }
    return data, {"dataset": DATASET.copy(), "sample_id": sample_id}, lineage


class EventContractTests(unittest.TestCase):
    def test_sources_and_localization_capabilities(self):
        validate_event(fixture())
        validate_event(prediction())
        validate_event(prediction(clip_only=False))
        for field, value in (
            ("source_type", "DERIVED_ANALYTICS"), ("schema_version", "2.0.0"),
            ("asset_class", "real"), ("confidence", 0.8), ("action_class", "purchase"),
            ("sample_id", "a00001"), ("event_id", "../foo"), ("world_x", 2),
        ):
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_event({**fixture(), field: value})

    def test_malformed_numeric_values_and_interval_order(self):
        for value in (None, True, "0.2", float("nan"), float("inf"), -0.1, 1.1):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_event({**prediction(), "confidence": value})
        item = fixture()
        item["temporal"].update(start=0.7, end=0.7)
        validate_event(item)
        item["temporal"]["end"] = 0.5
        with self.assertRaisesRegex(ValueError, "Reversed interval"):
            validate_event(item)

    def test_clip_rows_cannot_claim_localization(self):
        item = prediction()
        item["temporal"] = fixture()["temporal"]
        with self.assertRaisesRegex(ValueError, "temporal state"):
            validate_event(item)
        item = prediction()
        item["model"]["output_capabilities"].append("CONTACT_POINTS")
        with self.assertRaisesRegex(ValueError, "class-only"):
            validate_event(item)
        item = prediction(clip_only=False)
        item["model"]["output_capabilities"].remove("CONTACT_POINTS")
        with self.assertRaisesRegex(ValueError, "contact state"):
            validate_event(item)

    def test_annotation_adapter_binds_bytes_and_sample_scope(self):
        action = {
            "label": "touch",
            "start": 0.5,
            "end": 0.5,
            "spatial": {"action_cam": {"rank0": {"x": 0.4, "y": 0.9}}},
        }
        raw, scope, lineage = metadata([action])
        event, = annotation_events(raw, scope, lineage)
        self.assertEqual(event["annotation"], lineage)
        self.assertEqual(event["temporal"]["end"], 0.5)
        self.assertEqual(event["contacts"]["rank1"], {"state": "MISSING", "x": None, "y": None})
        self.assertIsNone(event["model"])
        self.assertIsNone(event["confidence"])
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            annotation_events(raw + b" ", scope, lineage)
        with self.assertRaisesRegex(ValueError, "sample scope"):
            annotation_events(raw, {**scope, "sample_id": IDS[2]}, lineage)
        with self.assertRaisesRegex(ValueError, "archive digest"):
            annotation_events(raw, scope, {**lineage, "archive_sha256": "f" * 64})
        with self.assertRaisesRegex(ValueError, "annotation lineage"):
            validate_event({**prediction(), "annotation": lineage})
        self.assertEqual(annotation_events(*metadata([])), [])
        with self.assertRaisesRegex(ValueError, "Invalid action annotation"):
            annotation_events(*metadata(None))


class EventBundleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="retail-event-test-", dir=Path.cwd())
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def publish(self, records, key="run-a", **overrides):
        options = {
            "dataset": DATASET,
            "sample_ids": IDS,
            "source_type": "SIMULATION",
            "coverage": dict.fromkeys(IDS, "PROCESSED"),
        }
        return publish_bundle(self.root, key, records, **{**options, **overrides})

    def metrics(self, bundle):
        return {row["name"]: row for row in summarize_bundle(bundle)["metrics"]}

    def test_sample_count_oracle(self):
        bundle = self.publish([fixture(), fixture(event_id="e-1", action="put"), fixture(IDS[1])])
        result = self.metrics(bundle)
        self.assertEqual(result["interaction_count"]["value"], 3)
        self.assertEqual(result["interaction_count"]["denominator"], 3)
        self.assertEqual(result["take_share"]["value"], 2 / 3)
        self.assertEqual(result["touch_share"]["value"], 0)
        self.assertEqual(result["positive_sample_fraction"]["value"], 2 / 3)
        self.assertEqual(result["no_event_sample_fraction"]["value"], 1 / 3)
        self.assertEqual(result["multi_event_sample_fraction"]["value"], 1 / 3)
        self.assertFalse(any("confidence" in metric for metric in result))

    def test_empty_distinguished_from_missing(self):
        coverage = {**dict.fromkeys(IDS, "PROCESSED"), IDS[2]: "UNAVAILABLE"}
        bundle = self.publish([], coverage=coverage)
        empty = query_bundle(self.root, "run-a", source_type="SIMULATION", sample_id=IDS[1])
        self.assertEqual(empty["status"], "AVAILABLE")
        self.assertEqual(empty["records"], [])
        missing = query_bundle(self.root, "run-a", source_type="SIMULATION", sample_id=IDS[2])
        self.assertEqual(missing["status"], "NOT_AVAILABLE")
        result = self.metrics(bundle)
        self.assertEqual(result["unavailable_sample_count"]["value"], 1)
        self.assertEqual(result["interaction_count"]["validity"], "INCOMPLETE_COVERAGE")
        self.assertIsNone(result["no_event_sample_fraction"]["value"])
        bundle = self.publish([], "run-b")
        result = self.metrics(bundle)
        self.assertEqual(result["interaction_count"]["value"], 0)
        self.assertEqual(result["no_event_sample_fraction"]["value"], 1)
        self.assertEqual(result["take_share"]["validity"], "NO_DENOMINATOR")
        self.assertIsNone(result["take_share"]["value"])
        bundle = self.publish([], "run-zero", sample_ids=[], coverage={})
        self.assertIsNone(self.metrics(bundle)["interaction_count"]["value"])

    def test_clip_scores_do_not_enter_event_counts(self):
        clip = prediction()
        model = clip["model"]
        bundle = self.publish([clip], source_type="PREDICTION", model=model)
        result = self.metrics(bundle)
        self.assertNotIn("interaction_count", result)
        self.assertEqual(result["take_scored_sample_fraction"]["value"], 1 / 3)
        self.assertEqual(result["take_confidence_0_8_to_1_inclusive_fraction"]["value"], 1)
        self.assertIsNone(result["touch_confidence_0_8_to_1_inclusive_fraction"]["value"])
        with self.assertRaisesRegex(ValueError, "Duplicate clip class score"):
            self.publish([clip, {**clip, "event_id": "p-other"}], "duplicate-score", source_type="PREDICTION", model=model)

    def test_annotation_never_falls_back_for_prediction(self):
        _, _, lineage = metadata([])
        self.publish(
            [], sample_ids=[IDS[0]], coverage={IDS[0]: "PROCESSED"},
            annotation_lineage={IDS[0]: lineage}, source_type="ANNOTATION",
        )
        absence = query_bundle(self.root, "predictions", source_type="PREDICTION")
        self.assertEqual(absence["status"], "NOT_AVAILABLE")
        self.assertEqual(absence["records"], [])
        with self.assertRaisesRegex(ValueError, "source channel"):
            load_bundle(self.root, "run-a", source_type="PREDICTION")
        result = summarize_bundle(None, dataset=DATASET, sample_ids=IDS, source_type="PREDICTION")
        self.assertEqual(result["status"], "NOT_AVAILABLE")
        self.assertTrue(all(metric["value"] is None for metric in result["metrics"]))

    def test_duplicate_mixed_scope_and_model_mismatch_fail_closed(self):
        mutated_split = fixture()
        mutated_split["dataset"]["split"] = "train"
        for records in ([fixture(), fixture()], [fixture("000000")], [mutated_split], [prediction()]):
            with self.subTest(records=records), self.assertRaises(ValueError):
                self.publish(records)
            self.assertFalse((self.root / "run-a").exists())
        item = prediction()
        wrong_model = {**item["model"], "preprocess_sha256": "d" * 64}
        with self.assertRaisesRegex(ValueError, "bundle model"):
            self.publish([item], source_type="PREDICTION", model=wrong_model)
        coverage = {**dict.fromkeys(IDS, "PROCESSED"), IDS[0]: "UNAVAILABLE"}
        with self.assertRaisesRegex(ValueError, "outside the processed source scope"):
            self.publish([fixture()], coverage=coverage)

    def test_missing_linked_unlisted_and_tampered_artifacts(self):
        bundle = self.publish([fixture()])
        path = self.root / "run-a"
        events = path / "events.jsonl"
        original = events.read_bytes()
        events.write_bytes(original + b" ")
        with self.assertRaisesRegex(ValueError, "integrity mismatch"):
            load_bundle(self.root, "run-a", source_type="SIMULATION")
        events.unlink()
        with self.assertRaisesRegex(ValueError, "Missing or unlisted"):
            load_bundle(self.root, "run-a", source_type="SIMULATION")
        events.write_bytes(original)
        manifest = path / "manifest.json"
        manifest.write_bytes(manifest.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "Manifest SHA-256"):
            load_bundle(self.root, "run-a", source_type="SIMULATION", expected_manifest_sha256=bundle.manifest_sha256)
        unlisted = path / "extra.txt"
        unlisted.write_bytes(b"unlisted")
        with self.assertRaisesRegex(ValueError, "Missing or unlisted"):
            load_bundle(self.root, "run-a", source_type="SIMULATION")
        unlisted.unlink()
        events.unlink()
        outside = self.root / "outside.jsonl"
        outside.write_bytes(original)
        os.link(outside, events)
        with self.assertRaisesRegex(ValueError, "regular artifact"):
            load_bundle(self.root, "run-a", source_type="SIMULATION")

    def test_paths_and_immutable_names(self):
        bundle = self.publish([fixture()])
        for invalid in ("../escape", "CON", "ab/c", "run-a", "RUN-A"):
            with self.subTest(run=invalid), self.assertRaises(ValueError):
                self.publish([], invalid)
        self.assertEqual(load_bundle(self.root, "run-a", source_type="SIMULATION").records, bundle.records)
        with self.assertRaisesRegex(ValueError, "Parent traversal"):
            load_bundle(self.root / "..", "run-a", source_type="SIMULATION")
        with self.assertRaisesRegex(ValueError, "Pinned run is missing"):
            load_bundle(self.root, "missing", source_type="SIMULATION", expected_manifest_sha256="a" * 64)

    def test_two_writers_publish_only_once(self):
        def attempt():
            try:
                return self.publish([fixture()])
            except (ValueError, FileExistsError):
                return None

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: attempt(), range(2)))
        self.assertEqual(sum(result is not None for result in results), 1)
        self.assertEqual([item.name for item in self.root.iterdir()], ["run-a"])

    def test_valid_hashes_do_not_override_manifest_or_record_validation(self):
        self.publish([fixture()])
        run = self.root / "run-a"
        manifest_path = run / "manifest.json"
        events_path = run / "events.jsonl"
        manifest = json.loads(manifest_path.read_bytes())
        rows = events_path.read_bytes()
        events_path.write_bytes(rows + rows)
        manifest["events"].update(count=2, sha256=hashlib.sha256(rows + rows).hexdigest(), bytes=2 * len(rows))
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Duplicate event identity"):
            load_bundle(self.root, "run-a", source_type="SIMULATION")
        manifest["events"]["file"] = "../other.jsonl"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Unexpected event artifact path"):
            load_bundle(self.root, "run-a", source_type="SIMULATION")


if __name__ == "__main__":
    unittest.main()
