"""Source-decoded oracle-only RGB; interval conditioning is not end-to-end inference."""
# ruff: noqa: E402

import argparse
import hashlib
import importlib.util
import json
import sys
import time
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

# Reuse the already-installed CPython3.12 Pillow wheel by a narrow package spec.
# Do not add the GPU site-packages directory to sys.path or alter either env.
PILLOW_ROOT = Path("D:/SmartStore_Envs/ra-gpu/Lib/site-packages/PIL")
if importlib.util.find_spec("PIL") is None:
    pillow_spec = importlib.util.spec_from_file_location(
        "PIL", PILLOW_ROOT / "__init__.py", submodule_search_locations=[str(PILLOW_ROOT)]
    )
    pillow_module = importlib.util.module_from_spec(pillow_spec)
    sys.modules["PIL"] = pillow_module
    pillow_spec.loader.exec_module(pillow_module)
from PIL import Image
from PIL import __version__ as pillow_version

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from packages.retailaction_component_diagnostics import interval_indices
from packages.retailaction_model import fuse_features, grid_features
from packages.retailaction_source import RetailActionSource
from scripts.build_ra04_features import peak_memory

REPORT = ROOT / "reports/generated/ra-06-retailaction"
RA1 = ROOT / "reports/generated/ra-01-retailaction"
RA2 = ROOT / "reports/generated/ra-02-retailaction"
REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def events(report):
    fitting = read(report / "ORACLE_INTERVAL_DIAGNOSTIC/S1.json")["events"]
    dev = read(report / "ORACLE_INTERVAL_DIAGNOSTIC/DEV.json")["events"]
    if len(fitting) != 1220 or len(dev) != 1000:
        raise ValueError("EVENT_SCOPE_DRIFT")
    if {row["sample_id"] for row in fitting} & {row["sample_id"] for row in dev}:
        raise ValueError("FITTING_DEVELOPMENT_LEAKAGE")
    rows = fitting + dev
    if len({row["event_key"] for row in rows}) != len(rows) or any(
        row["split"] != "train" for row in rows
    ):
        raise ValueError("ORACLE_EVENT_KEY_OR_SPLIT")
    return rows


def config(report):
    encoder_config = (
        ROOT / "reports/generated/ra-06-retailaction/weights/ra06-mobilenetv4/config.json"
    )
    spec = read(encoder_config)["pretrained_cfg"]
    if (
        spec["input_size"] != [3, 224, 224]
        or spec["interpolation"] != "bicubic"
        or spec["crop_mode"] != "center"
    ):
        raise ValueError("PUBLISHER_GEOMETRY_CHANGED")
    return {
        "asset_class": "synthetic",
        "scope": "ORACLE_INTERVAL_DIAGNOSTIC",
        "use_as_event_engine_prediction": False,
        "dataset_revision": REVISION,
        "test_selected": False,
        "mapping": "normalized encoded index i/(N-1), conditional internal [start,end)",
        "empty_membership": "nearest midpoint frame, explicitly flagged; no dropped events",
        "sampling": "8 nearest-even equal indices over eligible original frames; repeats explicit",
        "RGB112": "direct OpenCV INTER_LINEAR from original BGR->RGB; no spatial crop",
        "MN224": {
            "publisher_config_sha256": sha(encoder_config),
            "pretrained_cfg": spec,
            "pixel_preprocess": "Pillow short-side resize floor(224/crop_pct) bicubic then centered224; normalize only during encoder extraction",
            "pillow_version": pillow_version,
            "pillow_image_module_sha256": sha(Path(Image.__file__)),
        },
        "inputs": {
            name: sha(report / "ORACLE_INTERVAL_DIAGNOSTIC" / f"{name}.json")
            for name in ("S1", "DEV", "TINY_BALANCED")
        },
        "source_hashes": {
            name: sha(ROOT / name)
            for name in (
                "scripts/build_ra06_oracle_cache.py",
                "packages/retailaction_component_diagnostics/__init__.py",
            )
        },
        "layout": {
            "oracle-rgb112.npy": [2220, 2, 8, 112, 112, 3],
            "oracle-mn224.npy": [2220, 2, 8, 224, 224, 3],
            "oracle-f0.npy": [2220, 1154],
        },
        "budgets": {"bytes": 8 * 1024**3, "parent_ram": 3 * 1024**3, "seconds": 1800},
    }


def spatial_mn(rgb, spec):
    image = Image.fromarray(rgb)
    resize = int(224 / spec["crop_pct"])
    width, height = image.size
    if width <= height:
        size = (resize, int(resize * height / width))
    else:
        size = (int(resize * width / height), resize)
    image = image.resize(size, resample=Image.Resampling.BICUBIC)
    left = int(round((size[0] - 224) / 2))
    top = int(round((size[1] - 224) / 2))
    return np.asarray(image.crop((left, top, left + 224, top + 224)))


def build(report, pin):
    settings = read(report / "ORACLE_CACHE_CONFIG.json")
    if sha(report / "ORACLE_CACHE_CONFIG.json") != pin or settings != config(report):
        raise ValueError("ORACLE_CACHE_CONFIG_DRIFT")
    rows = events(report)
    target = report / "ORACLE_CROP_CACHE"
    target.mkdir(exist_ok=False)
    arrays = {}
    start = time.perf_counter()
    for name, shape in settings["layout"].items():
        arrays[name] = np.lib.format.open_memmap(
            target / name,
            mode="w+",
            dtype=np.float32 if name.endswith("f0.npy") else np.uint8,
            shape=tuple(shape),
        )
    source = RetailActionSource(
        Path("D:/RetailAction"),
        RA2 / "data/retailaction.sqlite3",
        RA1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        RA1 / "EVIDENCE/sample_index.jsonl",
    )
    groups = defaultdict(list)
    for index, row in enumerate(rows):
        groups[row["sample_id"]].append((index, row))
    mappings = [None] * len(rows)
    try:
        with TemporaryDirectory(dir=target, prefix="decode-") as scratch:
            for number, (sid, selected_events) in enumerate(sorted(groups.items())):
                inspected = source.inspect_sample("train", sid)
                pair = source.read_pair("train", sid)
                f0_frames = {
                    index: np.empty((2, 8, 64, 64, 3), dtype=np.uint8)
                    for index, _ in selected_events
                }
                for index, row in selected_events:
                    if inspected["metadata_sha256"] != row["metadata_sha256"]:
                        raise ValueError("ANNOTATION_METADATA_DRIFT")
                    mappings[index] = {
                        "event_key": row["event_key"],
                        "metadata_sha256": row["metadata_sha256"],
                        "mapping": {},
                    }
                for view_index, rank in enumerate(("rank0", "rank1")):
                    info = inspected["views"][rank]
                    if not info["video_available"]:
                        raise ValueError("MISSING_ORACLE_VIEW")
                    choices = {}
                    needed = set()
                    for index, row in selected_events:
                        chosen, note = interval_indices(info["frames"], row["start"], row["end"])
                        choices[index] = chosen
                        needed.update(chosen)
                        mappings[index]["mapping"][rank] = {
                            **note,
                            "encoded_indices": chosen,
                            "frames": info["frames"],
                            "video_sha256": info["video_sha256"],
                        }
                    path = Path(scratch) / f"{rank}.mp4"
                    path.write_bytes(pair[rank])
                    capture = cv2.VideoCapture(str(path))
                    cache = {}
                    try:
                        for frame_index in range(info["frames"]):
                            okay, bgr = capture.read()
                            if not okay:
                                raise ValueError("DECODED_FRAME_COUNT_SHORT")
                            if frame_index in needed:
                                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                                cache[frame_index] = (
                                    cv2.resize(rgb, (112, 112), interpolation=cv2.INTER_LINEAR),
                                    spatial_mn(rgb, settings["MN224"]["pretrained_cfg"]),
                                    cv2.resize(rgb, (64, 64), interpolation=cv2.INTER_LINEAR),
                                )
                        if capture.read()[0]:
                            raise ValueError("DECODED_FRAME_COUNT_LONG")
                    finally:
                        capture.release()
                        path.unlink(missing_ok=True)
                    for index, _ in selected_events:
                        for slot, frame_index in enumerate(choices[index]):
                            rgb112, mn224, rgb64 = cache[frame_index]
                            arrays["oracle-rgb112.npy"][index, view_index, slot] = rgb112
                            arrays["oracle-mn224.npy"][index, view_index, slot] = mn224
                            f0_frames[index][view_index, slot] = rgb64
                for index, _ in selected_events:
                    arrays["oracle-f0.npy"][index] = fuse_features(
                        np.stack([grid_features(view) for view in f0_frames[index]]),
                        "masked_mean_pair",
                    )
                if (number + 1) % 64 == 0:
                    # Re-open read/write mappings to bound resident decoded-cache pages.
                    for name in list(arrays):
                        arrays[name].flush()
                        arrays[name]._mmap.close()
                        arrays[name] = np.load(target / name, mmap_mode="r+", allow_pickle=False)
                    print(
                        json.dumps(
                            {
                                "clips": number + 1,
                                "events": sum(item is not None for item in mappings),
                                "wall_s": time.perf_counter() - start,
                                "peak_ram": peak_memory(),
                            }
                        ),
                        flush=True,
                    )
                if (
                    peak_memory() > settings["budgets"]["parent_ram"]
                    or time.perf_counter() - start > settings["budgets"]["seconds"]
                ):
                    raise RuntimeError("ORACLE_CACHE_RESOURCE_GUARD")
        for array in arrays.values():
            array.flush()
            array._mmap.close()
        files = {
            name: {
                "path": name,
                "sha256": sha(target / name),
                "shape": shape,
                "bytes": (target / name).stat().st_size,
                "dtype": "float32" if name.endswith("f0.npy") else "uint8",
            }
            for name, shape in settings["layout"].items()
        }
        if sum(item["bytes"] for item in files.values()) > settings["budgets"]["bytes"]:
            raise RuntimeError("ORACLE_CACHE_DISK_BUDGET")
        value = {
            "asset_class": "real",
            "scope": "ORACLE_INTERVAL_DIAGNOSTIC",
            "use_as_event_engine_prediction": False,
            "dataset_revision": REVISION,
            "test_selected": False,
            "original_validation_selected": False,
            "config_sha256": pin,
            "files": files,
            "event_keys": [row["event_key"] for row in rows],
            "events": rows,
            "mappings": mappings,
            "wall_s": time.perf_counter() - start,
            "peak_parent_ram_bytes": peak_memory(),
        }
        write(target / "manifest.json", value)
        print(
            json.dumps(
                {
                    "status": "PASS",
                    "events": len(rows),
                    "clips": len(groups),
                    "manifest_sha256": sha(target / "manifest.json"),
                    "wall_s": value["wall_s"],
                }
            ),
            flush=True,
        )
    except BaseException as exc:
        write(
            target / "FAILURE.json",
            {"asset_class": "real", "error": repr(exc), "wall_s": time.perf_counter() - start},
        )
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("freeze", "build"))
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--config-sha")
    args = parser.parse_args()
    if args.command == "freeze":
        write(args.report / "ORACLE_CACHE_CONFIG.json", config(args.report))
        print(sha(args.report / "ORACLE_CACHE_CONFIG.json"))
    else:
        if not args.config_sha:
            parser.error("--config-sha required")
        build(args.report, args.config_sha)
