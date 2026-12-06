"""Freeze/build a new bounded RGB8x112 cache; never reuses resized64 pixels."""

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parents[1]
ROOT = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(HERE), str(ROOT)]

import cv2
import numpy as np
from packages.retailaction_learned_video import FRAMES, REVISION, SIZE, decode
from packages.retailaction_source import RetailActionSource
from scripts.build_ra04_features import peak_memory

DATA_REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
REPORT = ROOT / "reports/generated/ra-05-retailaction"
RA1 = ROOT / "reports/generated/ra-01-retailaction"
RA2 = ROOT / "reports/generated/ra-02-retailaction"


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False)
        stream.write("\n")


def scope(report):
    manifests = report / "TRAINING_DATA_MANIFESTS"
    fitting = read(manifests / "S2_BACKGROUND_ENRICHED.json")["sample_ids"]
    dev = read(manifests / "DEV_MODEL_SELECTION1024.json")["sample_ids"]
    val = read(RA2 / "cpu-baseline-v1/selection.json")["validation_sample_ids"]
    if (len(fitting) != len(set(fitting)) or len(fitting) != 2352
            or len(dev) != 1024 or len(val) != 1277 or set(fitting) & set(dev)):
        raise ValueError("WRONG_COHORT_OR_LEAKAGE")
    return [["train", sid] for sid in sorted(set(fitting) | set(dev))] + [
        ["validation", sid] for sid in val]


def config(report):
    manifests = report / "TRAINING_DATA_MANIFESTS"
    return {"asset_class": "synthetic", "dataset_revision": DATA_REVISION,
            "preprocess_revision": REVISION, "shape": [len(scope(report)), 2, FRAMES, SIZE, SIZE, 3],
            "dtype": "uint8", "ranks": ["rank0", "rank1"],
            "test_selected": False, "input_modalities": ["RGB"],
            "sampling": "nearest-even round(linspace(0,verified_encoded_count-1,8))",
            "resize": "OpenCV INTER_LINEAR; BGR->RGB; 112x112",
            "timebase": "encoded index only; no fabricated physical timestamps",
            "missing_view": "fail closed for missing encoded rank; model mask synthetic-tested",
            "cohort_sha256": {name: sha(manifests / name) for name in (
                "MANIFEST.json", "S1.json", "S2_BACKGROUND_ENRICHED.json",
                "DEV_MODEL_SELECTION1024.json", "SANITY8.json")},
            "source_sha256": {name: sha(HERE / name) for name in (
                "scripts/build_ra05_video_cache.py", "packages/retailaction_learned_video/__init__.py")},
            "input_sha256": {"sample_index": sha(RA1 / "EVIDENCE/sample_index.jsonl"),
                             "archive_manifest": sha(RA1 / "VERIFIED_ARCHIVE_MANIFEST.json"),
                             "validation_selection": sha(RA2 / "cpu-baseline-v1/selection.json")},
            "budgets": {"disk_bytes": 4 * 1024**3, "parent_ram_bytes": 3 * 1024**3,
                        "wall_seconds": 1800},
            "runtime": {"python": sys.version.split()[0], "numpy": np.__version__,
                        "opencv": cv2.__version__}}


def build(report, pin):
    frozen = report / "VIDEO_CACHE_CONFIG.json"
    if sha(frozen) != pin or read(frozen) != config(report):
        raise ValueError("CACHE_CONFIG_OR_SOURCE_DRIFT")
    settings = read(frozen)
    target = report / "video-rgb8-112-v1"
    target.mkdir(exist_ok=False)
    start = time.perf_counter()
    keys = scope(report)
    source = RetailActionSource(Path("D:/RetailAction"), RA2 / "data/retailaction.sqlite3",
                               RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
                               RA1 / "EVIDENCE/sample_index.jsonl")
    if source.revision != DATA_REVISION or source.asset_class != "real":
        raise ValueError("DATASET_SCOPE_DRIFT")
    pixels = np.lib.format.open_memmap(target / "rgb.npy", mode="w+", dtype=np.uint8,
                                      shape=tuple(settings["shape"]))
    rows = []
    try:
        with TemporaryDirectory(dir=target, prefix="decode-") as scratch:
            for number, (split, sid) in enumerate(keys):
                inspected = source.inspect_sample(split, sid)
                pair = source.read_pair(split, sid)
                mappings = {}
                for rank_index, rank in enumerate(("rank0", "rank1")):
                    view = inspected["views"][rank]
                    if not view["video_available"]:
                        raise ValueError(f"MISSING_ENCODED_VIEW_{split}_{sid}_{rank}")
                    pixels[number, rank_index], selected = decode(pair[rank], view["frames"], scratch)
                    mappings[rank] = {"view_available": True, "video_sha256": view["video_sha256"],
                                      "decoded_frames": view["frames"], "encoded_indices": selected,
                                      "frame_timestamps_status": view["frame_timestamps_status"]}
                rows.append({"asset_class": "real", "split": split, "sample_id": sid,
                             "metadata_sha256": inspected["metadata_sha256"],
                             "archive_sha256": inspected["archive_sha256"], "mapping": mappings})
                if (time.perf_counter() - start > settings["budgets"]["wall_seconds"]
                        or peak_memory() > settings["budgets"]["parent_ram_bytes"]):
                    raise RuntimeError("CACHE_RESOURCE_BUDGET")
                if (number + 1) % 250 == 0:
                    print(json.dumps({"clips": number + 1, "wall_s": time.perf_counter() - start,
                                      "peak_parent_ram_bytes": peak_memory()}), flush=True)
        pixels.flush()
        del pixels
        payload = target / "rgb.npy"
        if payload.stat().st_size > settings["budgets"]["disk_bytes"]:
            raise RuntimeError("CACHE_DISK_BUDGET")
        result = {"asset_class": "real", "dataset_revision": DATA_REVISION,
                  "test_selected": False, "preprocess_revision": REVISION,
                  "config_sha256": pin, "source_sha256": settings["source_sha256"],
                  "keys": keys, "samples": rows, "input_modalities": ["RGB"],
                  "file": {"path": "rgb.npy", "sha256": sha(payload),
                           "bytes": payload.stat().st_size, "shape": settings["shape"],
                           "dtype": "uint8"},
                  "wall_s": time.perf_counter() - start, "peak_parent_ram_bytes": peak_memory()}
        write(target / "manifest.json", result)
        print(json.dumps({"status": "PASS", "clips": len(keys),
                          "manifest_sha256": sha(target / "manifest.json"),
                          "wall_s": result["wall_s"], "bytes": payload.stat().st_size}), flush=True)
    except BaseException as exc:
        write(target / "FAILURE.json", {"asset_class": "real", "error": repr(exc),
                                        "completed_clips": len(rows), "wall_s": time.perf_counter() - start})
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("freeze", "build"))
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--config-sha")
    args = parser.parse_args()
    if args.command == "freeze":
        write(args.report / "VIDEO_CACHE_CONFIG.json", config(args.report))
        print(sha(args.report / "VIDEO_CACHE_CONFIG.json"))
    else:
        if not args.config_sha:
            parser.error("--config-sha required")
        build(args.report, args.config_sha)
