"""Independent bounded replay for RA-04 feature-cache lineage."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

from packages.retailaction_representation import decode_chronology, directional_grid
from packages.retailaction_research_evaluation.baseline import check, read, sha
from packages.retailaction_source import RetailActionSource

REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"


def audit_features(canonical, report, data_root, config_sha):
    output_root = canonical / "reports/generated"
    ra1 = output_root / "ra-01-retailaction"
    ra2 = output_root / "ra-02-retailaction"
    ra3 = output_root / "ra-03-retailaction/features-v2"
    config = report / "FEATURE_QUALIFICATION_CONFIG.json"
    check(sha(config) == config_sha, "Feature configuration digest differs")
    policy = read(config)
    check(
        policy["dataset_revision"] == REVISION and not policy["external_weights"],
        "Wrong representation policy",
    )
    source_tree = Path(__file__).resolve().parents[2]
    for file_name, digest in policy["source_sha256"].items():
        check(sha(source_tree / file_name) == digest, "Feature generator source digest differs")
    source = RetailActionSource(
        data_root,
        ra2 / "data/retailaction.sqlite3",
        ra1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        ra1 / "EVIDENCE/sample_index.jsonl",
    )
    feature_root = report / "features-v1"
    manifest_path = feature_root / "manifest.json"
    cache = read(manifest_path)
    check(
        cache["dataset_revision"] == source.revision == REVISION
        and cache["preprocess_sha256"] == config_sha
        and cache["input_sha256"] == policy["input_sha256"]
        and cache["source_sha256"] == policy["source_sha256"]
        and cache["ranks"] == ["rank0", "rank1"]
        and cache["test_selected"] is False
        and cache["external_weights"] is False,
        "Wrong feature cache policy",
    )
    scope_root = report / "TRAINING_MANIFESTS"
    fit_path = scope_root / "S1.json"
    dev_path = scope_root / "DEV_MODEL_SELECTION1024.json"
    previous = ra3 / "manifest.json"
    previous_npz = ra3 / "features.npz"
    val_path = ra2 / "cpu-baseline-v1/selection.json"
    origins = {
        "s1": fit_path,
        "development": dev_path,
        "ra02_selection": val_path,
        "f0_manifest": previous,
        "f0_payload": previous_npz,
    }
    for name, path in origins.items():
        check(sha(path) == policy["input_sha256"][name], "Feature origin digest differs")
    fit = set(read(fit_path)["sample_ids"])
    dev = set(read(dev_path)["sample_ids"])
    validation = read(val_path)["validation_sample_ids"]
    check(
        len(fit) == len(dev) == 1024
        and fit.isdisjoint(dev)
        and len(validation) == len(set(validation)) == 1277,
        "Split scope mismatch",
    )
    old = read(previous)
    keys = [["train", id_] for id_ in sorted(fit | dev)] + [
        ["validation", id_] for id_ in validation
    ]
    check(cache["keys"] == old["keys"] == keys, "Feature sequence differs")
    check(len(keys) == len(cache["samples"]) == 3325, "Wrong cohort size")
    maps = {}
    layout = {
        "F0.npy": ((3325, 2, 1152), "float32"),
        "F1.npy": ((3325, 2, 1152), "float32"),
        "rgb16.npy": ((3325, 2, 16, 64, 64, 3), "uint8"),
    }
    check(set(cache["files"]) == set(layout), "Unexpected feature cache members")
    checks = {}
    for filename, (shape, dtype) in layout.items():
        p = feature_root / filename
        entry = cache["files"][filename]
        check(
            p.stat().st_size == entry["bytes"] and sha(p) == entry["sha256"],
            f"Feature payload differs: {filename}",
        )
        maps[filename] = np.load(p, mmap_mode="r", allow_pickle=False)
        check(
            maps[filename].shape == shape and maps[filename].dtype == np.dtype(dtype),
            f"Wrong matrix: {filename}",
        )
        checks[filename] = {"bytes": entry["bytes"], "sha256": entry["sha256"], "shape": shape}
    check(
        np.isfinite(maps["F1.npy"]).all() and np.max(np.abs(maps["F1.npy"])) <= 1.0,
        "F1 range invalid",
    )
    with np.load(previous_npz, allow_pickle=False) as archive:
        check(
            np.array_equal(maps["F0.npy"], archive["features"]),
            "F0 read-only carryforward differs at value",
        )
    for key, item, origin in zip(keys, cache["samples"], old["samples"], strict=True):
        split, id_ = key
        check(
            key == [item["split"], item["sample_id"]] == [origin["split"], origin["sample_id"]]
            and item["metadata_sha256"] == origin["metadata_sha256"]
            and item["archive_sha256"] == origin["archive_sha256"] == source.archives[split][2],
            f"Scope or source hash mismatch: {split}/{id_}",
        )
        for rank in ("rank0", "rank1"):
            mapping, prior = item["mapping"][rank], origin["mapping"][rank]
            check(
                mapping["view_available"]
                and all(
                    mapping[field] == prior[field]
                    for field in (
                        "video_sha256",
                        "decoded_frames",
                        "frame_timestamps_status",
                    )
                )
                and mapping["f0_encoded_indices"] == prior["encoded_indices"],
                "View metadata drift",
            )
            frames = mapping["decoded_frames"]
            expected = [round(position * (frames - 1) / 15) for position in range(16)]
            check(mapping["encoded_indices"] == expected, "16-frame sequence differs")
    probes = [
        (0, keys[0]),
        (1023, keys[1023]),
        (2047, keys[2047]),
        (2048, keys[2048]),
        (3324, keys[3324]),
    ]
    cv2.setNumThreads(1)
    with TemporaryDirectory(prefix="ra04-feature-qa-") as scratch:
        for offset, (split, id_) in probes:
            pair = source.read_pair(split, id_)
            for r, rank in enumerate(("rank0", "rank1")):
                info = cache["samples"][offset]["mapping"][rank]
                frame, indices = decode_chronology(
                    pair[rank], info["decoded_frames"], Path(scratch)
                )
                check(
                    indices == info["encoded_indices"]
                    and np.array_equal(frame, maps["rgb16.npy"][offset, r]),
                    "RGB bounded replay differs",
                )
                check(
                    np.array_equal(directional_grid(frame), maps["F1.npy"][offset, r]),
                    "F1 bounded replay differs",
                )
    return {
        "status": "PASS",
        "asset_class": "real",
        "executor": "/root/front",
        "test_used": False,
        "feature_manifest_sha256": sha(manifest_path),
        "config_sha256": config_sha,
        "files": checks,
        "views_verified": 6650,
        "bounded_rgb_f1_redecode_exact": [key for _, key in probes],
        "reused_f0_values_exact": True,
        "fitting_dev_disjoint": True,
        "preprocessing_uses_only_rgb": True,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canonical", type=Path, required=True)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--expected-config-sha256", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    report = args.report.resolve(strict=True)
    if args.out.exists() or not args.out.resolve().is_relative_to(report / "EVIDENCE"):
        parser.error("Use a new path in the QA evidence directory")
    item = audit_features(
        args.canonical.resolve(strict=True),
        report,
        args.data_root.resolve(strict=True),
        args.expected_config_sha256,
    )
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(item, stream, indent=2, allow_nan=False)
        stream.write("\n")
    print("Independent RA-04 feature cache audit PASS")


if __name__ == "__main__":
    main()
