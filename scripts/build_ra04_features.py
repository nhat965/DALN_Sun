"""Freeze and build bounded RetailAction F0/F1/RGB research features."""

import argparse
import ctypes
import hashlib
import json
import sys
import time
from ctypes import wintypes
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

STAGE = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(STAGE), str(CANONICAL)]

from packages.retailaction_representation import (
    FRAME_COUNT,
    GROUPS,
    SIZE,
    VECTOR_SIZE,
    decode_chronology,
    directional_grid,
)
from packages.retailaction_source import RetailActionSource

REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
RA1 = CANONICAL / "reports/generated/ra-01-retailaction"
RA2 = CANONICAL / "reports/generated/ra-02-retailaction"
RA3 = CANONICAL / "reports/generated/ra-03-retailaction/features-v2"
DEFAULT = STAGE / "reports/generated/ra-04-retailaction"
RANKS = ("rank0", "rank1")
BUDGET = 3 * 1024**3
WALL_LIMIT = 1200
EXPECTED = {
    "f0_manifest": "934e7ab2218d43f2b2c6120afd9101449257fcb144907fb26a8a1c995dba0c04",
    "f0_payload": "bcc0a021349c270fba4f5cb993d3806f89be3b68e7ef07027c2cfcd281cee0fc",
    "s1": "31eee07cab5e85510c80aae38a72df08804cf2c44f58c948979a68755975cfce",
    "development": "23c180080b8c563ff353b554ea4548dbc9de769f8f45a0bb6ae1f8026361c994",
    "ra02_selection": "3e43cac120c554b6d139424f5edc06e3f162a7e509a568b026dc4a0293a6ea9e",
}
LAYOUT = {
    "rgb16.npy": ((3325, 2, FRAME_COUNT, SIZE, SIZE, 3), "uint8"),
    "F1.npy": ((3325, 2, VECTOR_SIZE), "float32"),
    "F0.npy": ((3325, 2, VECTOR_SIZE), "float32"),
}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def publish(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(data, stream, sort_keys=True, indent=2, allow_nan=False)
        stream.write("\n")


def peak_memory():
    class Memory(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (key, ctypes.c_size_t)
            for key in (
                "PeakWorkingSetSize",
                "WorkingSetSize",
                "a",
                "b",
                "c",
                "d",
                "e",
                "f",
            )
        ]

    value = Memory()
    value.cb = ctypes.sizeof(value)
    handle = ctypes.windll.kernel32.GetCurrentProcess
    handle.restype = wintypes.HANDLE
    measure = ctypes.windll.psapi.GetProcessMemoryInfo
    measure.argtypes = [wintypes.HANDLE, ctypes.POINTER(Memory), wintypes.DWORD]
    if not measure(handle(), ctypes.byref(value), value.cb):
        raise RuntimeError("Memory measurement unavailable")
    return value.PeakWorkingSetSize


def freeze_config():
    sources = (
        "scripts/build_ra04_features.py",
        "packages/retailaction_representation/__init__.py",
    )
    return {
        "asset_class": "synthetic",
        "revision": "ra04-features-1.0.0",
        "dataset_revision": REVISION,
        "input_sha256": EXPECTED,
        "source_sha256": {name: sha(STAGE / name) for name in sources},
        "ranks": RANKS,
        "sampling": "full verified encoded frame sequence; round linspace(0,N-1,16); nearest-even; resize64 RGB",
        "f1_groups": GROUPS,
        "f1_cells": [2, 2],
        "f1_range": "RGB and absolute features normalized to [0,1]; signed features in [-1,1]",
        "missing_view": "fail closed if encoded pair incomplete",
        "external_weights": False,
        "layout": LAYOUT,
        "max_cache_bytes": BUDGET,
        "max_parent_peak_ram_bytes": BUDGET,
        "max_wall_seconds": WALL_LIMIT,
        "runtime": {
            "python": sys.version.split()[0],
            "opencv": cv2.__version__,
            "numpy": np.__version__,
        },
    }


def inputs(report):
    scopes = report / "TRAINING_MANIFESTS"
    paths = {
        "s1": scopes / "S1.json",
        "development": scopes / "DEV_MODEL_SELECTION1024.json",
        "ra02_selection": RA2 / "cpu-baseline-v1/selection.json",
        "f0_manifest": RA3 / "manifest.json",
        "f0_payload": RA3 / "features.npz",
    }
    for key, path in paths.items():
        if sha(path) != EXPECTED[key]:
            raise ValueError(f"Unpinned feature input: {key}")
    fit = set(read(paths["s1"])["sample_ids"])
    dev = set(read(paths["development"])["sample_ids"])
    validation = read(paths["ra02_selection"])["validation_sample_ids"]
    prior = read(paths["f0_manifest"])
    keys = [["train", sid] for sid in sorted(fit | dev)] + [
        ["validation", sid] for sid in validation
    ]
    if fit & dev or len(fit) != 1024 or len(dev) != 1024 or len(set(validation)) != 1277:
        raise ValueError("Invalid pinned cohort")
    prior_keys = [[row["split"], row["sample_id"]] for row in prior["samples"]]
    if keys != prior["keys"] or keys != prior_keys or prior["test_selected"]:
        raise ValueError("RA-03 feature keys differ from pinned train and validation")
    return keys, prior, paths["f0_payload"]


def sample_pair(source, key, original, scratch, destination):
    split, sample_id = key
    current = source.inspect_sample(split, sample_id)
    for field in ("metadata_sha256", "archive_sha256"):
        if current[field] != original[field]:
            raise ValueError(f"Changed sample lineage: {key}/{field}")
    if not all(current["views"][rank]["video_available"] for rank in RANKS):
        raise ValueError(f"Missing encoded rank: {key}")
    pair = source.read_pair(split, sample_id)
    mappings = {}
    for view, rank in enumerate(RANKS):
        info = current["views"][rank]
        prior = original["mapping"][rank]
        if (
            info["video_sha256"] != prior["video_sha256"]
            or info["frames"] != prior["decoded_frames"]
            or info["frame_timestamps_status"] != prior["frame_timestamps_status"]
        ):
            raise ValueError(f"Changed rank lineage: {key}/{rank}")
        frames, indices = decode_chronology(pair[rank], info["frames"], scratch)
        destination["rgb16.npy"][view] = frames
        destination["F1.npy"][view] = directional_grid(frames)
        mappings[rank] = {
            "video_sha256": info["video_sha256"],
            "decoded_frames": info["frames"],
            "encoded_indices": indices,
            "f0_encoded_indices": prior["encoded_indices"],
            "frame_timestamps_status": info["frame_timestamps_status"],
            "view_available": True,
        }
    return {
        "asset_class": "real",
        "split": split,
        "sample_id": sample_id,
        "metadata_sha256": current["metadata_sha256"],
        "archive_sha256": current["archive_sha256"],
        "mapping": mappings,
    }


def enforce_budget(start):
    if time.perf_counter() - start > WALL_LIMIT:
        raise RuntimeError("Feature wall budget exceeded")
    if peak_memory() > BUDGET:
        raise RuntimeError("Feature memory budget exceeded")


def build(report, index, dataset_root, expected_config_hash):
    start = time.perf_counter()
    config = report / "FEATURE_QUALIFICATION_CONFIG.json"
    if sha(config) != expected_config_hash or read(config) != json.loads(
        json.dumps(freeze_config())
    ):
        raise ValueError("Frozen feature qualification config or source changed")
    keys, prior, f0_payload = inputs(report)
    source = RetailActionSource(
        dataset_root,
        index,
        RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        RA1 / "EVIDENCE/sample_index.jsonl",
    )
    if source.revision != REVISION or source.asset_class != "real":
        raise ValueError("Unexpected dataset source")
    target = report / "features-v1"
    target.mkdir(exist_ok=False)
    try:
        arrays = {
            name: np.lib.format.open_memmap(target / name, mode="w+", dtype=dtype, shape=shape)
            for name, (shape, dtype) in LAYOUT.items()
        }
        with np.load(f0_payload, allow_pickle=False) as archive:
            f0 = archive["features"]
        if f0.shape != LAYOUT["F0.npy"][0] or f0.dtype != np.float32 or not np.isfinite(f0).all():
            raise ValueError("Invalid frozen F0 array")
        arrays["F0.npy"][:] = f0
        del f0
        records = []
        with TemporaryDirectory(dir=target, prefix="decode-") as scratch:
            for index_in_cache, key in enumerate(keys):
                destination = {
                    name: arrays[name][index_in_cache] for name in ("rgb16.npy", "F1.npy")
                }
                records.append(
                    sample_pair(source, key, prior["samples"][index_in_cache], scratch, destination)
                )
                del destination
                enforce_budget(start)
                if (index_in_cache + 1) % 100 == 0:
                    print(
                        json.dumps({"processed": index_in_cache + 1, "total": len(keys)}),
                        flush=True,
                    )
        for array in arrays.values():
            array.flush()
        del array
        arrays.clear()
        files = {
            name: {
                "sha256": sha(target / name),
                "bytes": (target / name).stat().st_size,
                "shape": shape,
                "dtype": dtype,
            }
            for name, (shape, dtype) in LAYOUT.items()
        }
        if sum(file["bytes"] for file in files.values()) > BUDGET:
            raise RuntimeError("Feature disk budget exceeded")
        enforce_budget(start)
        publish(
            target / "manifest.json",
            {
                "asset_class": "real",
                "dataset_revision": REVISION,
                "preprocess_revision": "ra04-features-1.0.0",
                "preprocess_sha256": expected_config_hash,
                "source_sha256": read(config)["source_sha256"],
                "input_sha256": EXPECTED,
                "keys": keys,
                "samples": records,
                "ranks": RANKS,
                "files": files,
                "representations": {
                    "F0": {
                        "origin": "bit-for-bit RA-03 cache reuse",
                        "encoder_revision": prior["encoder_revision"],
                        "preprocess_sha256": prior["preprocess_sha256"],
                    },
                    "F1": {"origin": "fresh RGB-only decode", "groups": GROUPS, "cells": [2, 2]},
                    "rgb16": {
                        "origin": "fresh RGB-only decode",
                        "frames": FRAME_COUNT,
                        "width": SIZE,
                        "height": SIZE,
                    },
                },
                "test_selected": False,
                "external_weights": False,
                "wall_s": time.perf_counter() - start,
                "peak_parent_ram_bytes": peak_memory(),
            },
        )
    except BaseException as error:
        publish(target / "FAILURE.json", {"error": str(error), "status": "FAIL_CLOSED"})
        raise
    print(
        json.dumps(
            {"status": "PASS", "clips": len(keys), "manifest_sha256": sha(target / "manifest.json")}
        ),
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("freeze", "build"))
    parser.add_argument("--report", type=Path, default=DEFAULT)
    parser.add_argument("--index", type=Path, default=RA2 / "data/retailaction.sqlite3")
    parser.add_argument("--dataset-root", type=Path, default=Path("D:/RetailAction"))
    parser.add_argument("--config-sha")
    args = parser.parse_args()
    if args.command == "freeze":
        config = args.report / "FEATURE_QUALIFICATION_CONFIG.json"
        publish(config, freeze_config())
        print(sha(config))
    else:
        if not args.config_sha:
            parser.error("--config-sha required for build")
        build(args.report, args.index, args.dataset_root, args.config_sha)


if __name__ == "__main__":
    main()
