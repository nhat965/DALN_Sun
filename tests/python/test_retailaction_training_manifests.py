"""Synthetic checks for RA-03 training cohort creation."""

import json
from hashlib import sha256
from itertools import combinations

import pytest
from packages.retailaction_research_data import manifests


def indexed_sample(index):
    key = f"{index:06d}"
    prefix = f"train/{key}"
    views = {
        rank: {
            "path": f"{prefix}/{rank}_video.mp4",
            "sha256": sha256(f"{key}/{rank}".encode()).hexdigest(),
            "frames": 32 + (index % 7 == 0),
        }
        for rank in manifests.RANKS
    }
    views["rank0"]["timestamp_status"] = "count_match"
    views["rank1"]["timestamp_status"] = "null" if index % 7 == 0 else "count_match"
    return {
        "asset_class": "synthetic",
        "sample_id": key,
        "metadata": {
            "path": f"{prefix}/metadata.json",
            "sha256": sha256(f"{key}/metadata".encode()).hexdigest(),
        },
        "views": views,
        "events_by_class": {
            "take": int(index % 5 != 0),
            "put": int(index % 11 == 0),
            "touch": int(index % 13 == 0),
        },
    }


def test_split_is_deterministic_and_label_blind():
    keys = [f"{index:06d}" for index in range(100)]
    order = manifests.development_order(keys)
    assert order == manifests.development_order(reversed(keys))
    independently_ranked = sorted(
        keys, key=lambda key: sha256(f"{manifests.REVISION}/train/{key}".encode()).hexdigest()
    )
    assert order[:20] == independently_ranked[:20]


def test_nested_fit_keep_multilabel_rare_and_coverage():
    entries = {row["sample_id"]: row for row in map(indexed_sample, range(1500))}
    development = set(manifests.development_order(entries)[:300])
    fitting = entries.keys() - development
    order = manifests.ordered_fit(entries, fitting)
    chosen = set(order[:1024])
    assert len(chosen) == 1024
    assert set(order) == fitting
    assert not (chosen & development)
    for label in ("put", "touch"):
        assert {key for key in fitting if entries[key]["events_by_class"][label]} <= chosen
    result = manifests.summarize(entries, sorted(chosen))
    assert (
        sum(result["clips_by_class_multilabel"].values())
        > 1024 - result["coverage_clips"]["no_action"]
    )
    for field in ("no_action", "multiple_events", "missing_timestamp", "variable_length"):
        assert result["coverage_clips"][field] >= 64
    assert result["duplicate_view_payload_exposures"] == 0


def test_cohort_build_pins_data_and_is_immutable(monkeypatch, tmp_path):
    # Internal test fixtures exercise the same code with small cohort sizes.
    entries = {row["sample_id"]: row for row in map(indexed_sample, range(1500))}
    baseline = sorted(entries)[:256]
    monkeypatch.setattr(manifests, "read_index", lambda path: entries)
    monkeypatch.setattr(manifests, "read_baseline", lambda path: baseline)
    monkeypatch.setattr(manifests, "TARGETS", {"S1": 1024, "S2": 1100, "S3": 1150})
    output = tmp_path / "new"
    manifests.build(None, None, output)
    snapshot = json.loads((output / "MANIFEST.json").read_text())
    for name, metadata in snapshot["files"].items():
        assert manifests.digest(output / name) == metadata["sha256"]
    cohorts = {}
    for name in ("S0", "S1", "S2", "S3", "S4", "DEVELOPMENT"):
        cohorts[name] = set(json.loads((output / f"{name}.json").read_text())["sample_ids"])
    for left, right in combinations(("S1", "S2", "S3", "S4"), 2):
        assert cohorts[left] < cohorts[right]
        assert not (cohorts[left] & cohorts["DEVELOPMENT"])
    assert cohorts["S0"] == set(baseline)
    assert (output / "MEMBERS.jsonl").exists()
    before = {p.name: p.read_bytes() for p in output.iterdir()}
    with pytest.raises(FileExistsError):
        manifests.build(None, None, output)
    assert {p.name: p.read_bytes() for p in output.iterdir()} == before


def test_payload_hash_mismatch_rejected(tmp_path):
    index = tmp_path / "candidate.jsonl"
    index.write_text("tampered", encoding="utf-8")
    with pytest.raises(ValueError, match="hash mismatch"):
        manifests.read_index(index)


def test_fitting_control_is_deterministic_and_touch_first():
    entries = {row["sample_id"]: row for row in map(indexed_sample, range(1500))}
    development = set(manifests.development_order(entries)[:300])
    fitting = entries.keys() - development
    s1 = manifests.ordered_fit(entries, fitting)[:1024]
    ids, initial, final = manifests.choose_control(entries, s1)
    assert len(ids) == len(set(ids)) == 256
    assert set(ids) <= set(s1)
    assert not (set(ids) & development)
    assert manifests.choose_control(entries, reversed(s1)) == (ids, initial, final)
    assert final["touch_any"] >= initial["touch_any"] == 64


def test_control_supplement_pins_without_altering_parent(monkeypatch, tmp_path):
    entries = {row["sample_id"]: row for row in map(indexed_sample, range(1500))}
    monkeypatch.setattr(manifests, "read_index", lambda path: entries)
    monkeypatch.setattr(manifests, "read_baseline", lambda path: sorted(entries)[:256])
    monkeypatch.setattr(manifests, "TARGETS", {"S1": 1024, "S2": 1100, "S3": 1150})
    output = tmp_path / "cohorts"
    manifests.build(None, None, output)
    baseline_files = {path.name: path.read_bytes() for path in output.iterdir()}
    manifests.build_control(None, output)
    receipt = json.loads((output / "CONTROL_MANIFEST.json").read_text())
    control = output / receipt["control_file"]
    assert receipt["control_sha256"] == manifests.digest(control)
    assert all((output / name).read_bytes() == data for name, data in baseline_files.items())
    before = control.read_bytes()
    with pytest.raises(FileExistsError):
        manifests.build_control(None, output)
    assert control.read_bytes() == before
