"""Freeze, sample and inspect RetailAction fitting annotations without relabeling."""

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

STAGE = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(STAGE), str(CANONICAL)]

from packages.retailaction_source import RetailActionSource

DEFAULT = STAGE / "reports/generated/ra-06-retailaction"
REV = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
CLASSES = ("take", "put", "touch")
RANKS = ("rank0", "rank1")
PINS = {
    "index": "a9114ae7bf31381cb522131ecc199d2bd51886b358bb28a9b7c7ace2e4b36349",
    "archives": "df4c5c10a6645c562ed1b1a42394ae2506e30fd7c1e788207fd12e444051c8e6",
    "S1": "31eee07cab5e85510c80aae38a72df08804cf2c44f58c948979a68755975cfce",
    "FITTING_POOL": "c4f4b724bed1cb215b33ae2e1f591ca42e7adb8266e4d2407bccd1011b0d0809",
    "DEV_MODEL_SELECTION1024": "23c180080b8c563ff353b554ea4548dbc9de769f8f45a0bb6ae1f8026361c994",
}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(data, stream, indent=2, allow_nan=False)
        stream.write("\n")


def check(test, message):
    if not test:
        raise ValueError(message)


def config():
    return {
        "asset_class": "synthetic",
        "protocol": "ra06-touch-annotation-review-1.0",
        "revision": REV,
        "source_pins": PINS,
        "source_script_sha256": sha(Path(__file__)),
        "seed": 1702,
        "matched_policy": "Touch deterministic SHA order. Per Touch, choose one unused event of each Take and Put from fitting; same single/multi stratum first, then minimum absolute u-span difference, then seeded SHA event key. If no exact stratum remains choose remaining nearest and report fallback.",
        "mapping": ["edge_endpoints:i/(N-1)", "edge_left:i/N"],
        "membership": "[start,end); all original encoded frames and unique round-linspace 8/16 indices",
        "tiny": "up to 8 distinct events per class sampled by seeded SHA; Touch, Put, Take priority with unique clip IDs across tiny subset; fitting S1 only",
        "review": "Decode full original frame counts, then bounded representative stills. No relabel, identity, motion continuity or physical seconds claims.",
    }


def source_paths():
    prior = CANONICAL / "reports/generated"
    cohort = prior / "ra-03-retailaction/TRAINING_DATA_MANIFESTS"
    ra1 = prior / "ra-01-retailaction"
    return {
        "index": ra1 / "EVIDENCE/sample_index.jsonl",
        "archives": ra1 / "VERIFIED_ARCHIVE_MANIFEST.json",
        **{
            name: cohort / f"{name}.json"
            for name in ("S1", "FITTING_POOL", "DEV_MODEL_SELECTION1024")
        },
    }


def check_pin(report, pin):
    cfg = report / "REVIEW_CONFIG.json"
    check(sha(cfg) == pin and read(cfg) == config(), "Frozen configuration changed")
    sources = source_paths()
    for name, path in sources.items():
        check(PINS[name] == sha(path), f"Source SHA differs: {name}")
    return sources


def rank_key(row):
    return hashlib.sha256(
        f"1702/{REV}/train/{row['sample_id']}/{row['annotation_ordinal']}".encode()
    ).hexdigest()


def event_rows(source):
    events = []
    for index, label in enumerate(source["labels"]):
        start, end = label["start"], label["end"]
        check(label["label"] in CLASSES and 0 <= start <= end <= 1, "Invalid raw label")
        points = label["spatial"]["action_cam"]
        p = {}
        for rank in RANKS:
            value = points.get(rank)
            if value is not None and all(
                axis in value and 0 <= value[axis] <= 1 for axis in ("x", "y")
            ):
                p[rank] = {axis: value[axis] for axis in ("x", "y")}
        events.append(
            {
                "asset_class": "real",
                "dataset_revision": REV,
                "split": "train",
                "sample_id": source["sample_id"],
                "annotation_ordinal": index,
                "event_key": f"train/{source['sample_id']}/{index}",
                "class": label["label"],
                "start": start,
                "end": end,
                "span_u": end - start,
                "contact_by_rank": p,
                "contact_available_by_rank": {rank: rank in p for rank in RANKS},
                "clip_event_count": len(source["labels"]),
                "clip_classes": sorted({item["label"] for item in source["labels"]}),
                "metadata_sha256": source["metadata_sha256"],
            }
        )
    return events


def membership(start, end, length, convention):
    denominator = max(length - 1, 1) if convention == "endpoints" else length
    return [i for i in range(length) if start <= i / denominator < end]


def sampled(length, n):
    return sorted(set(np.linspace(0, length - 1, n).round().astype(int).tolist()))


def match_examples(by_class):
    used = set()
    matches = []
    for touch in sorted(by_class["touch"], key=rank_key):
        row = {"touch": touch}
        for cls in ("take", "put"):
            candidates = [x for x in by_class[cls] if x["event_key"] not in used]
            choice = min(
                candidates,
                key=lambda x: (
                    (x["clip_event_count"] == 1) != (touch["clip_event_count"] == 1),
                    abs(x["span_u"] - touch["span_u"]),
                    rank_key(x),
                ),
            )
            used.add(choice["event_key"])
            row[cls] = choice
        matches.append(row)
    return matches


def load_events(src):
    scopes = {
        name: set(read(src[name])["sample_ids"])
        for name in ("S1", "FITTING_POOL", "DEV_MODEL_SELECTION1024")
    }
    fit, dev, s1 = scopes["FITTING_POOL"], scopes["DEV_MODEL_SELECTION1024"], scopes["S1"]
    check(
        len(fit) == 13778 and len(dev) == len(s1) == 1024 and not fit & dev and s1 <= fit,
        "Fitting/dev partitions invalid",
    )
    rows = {}
    with src["index"].open(encoding="utf-8") as stream:
        for line in stream:
            sample = json.loads(line)
            if sample["split"] == "train" and sample["sample_id"] in (fit | dev):
                check(sample["sample_id"] not in rows, "Duplicate sample index")
                rows[sample["sample_id"]] = event_rows(sample)
    check(len(rows) == len(fit | dev), "Incomplete index coverage")
    return scopes, rows


def oracles(report, src, pin):
    scopes, rows = load_events(src)
    folder = report / "ORACLE_INTERVAL_DIAGNOSTIC"
    folder.mkdir(exist_ok=False)
    selected = []
    used = set()
    fitting = [x for key in sorted(scopes["S1"]) for x in rows[key]]
    development = [x for key in sorted(scopes["DEV_MODEL_SELECTION1024"]) for x in rows[key]]
    for cls in reversed(CLASSES):
        for row in sorted((x for x in fitting if x["class"] == cls), key=rank_key):
            if row["sample_id"] not in used:
                selected.append(row)
                used.add(row["sample_id"])
            if sum(x["class"] == cls for x in selected) == 8:
                break
    for name, events in (("S1", fitting), ("DEV", development), ("TINY_BALANCED", selected)):
        write(
            folder / f"{name}.json",
            {
                "asset_class": "real",
                "scope": "ORACLE_INTERVAL_DIAGNOSTIC",
                "use_as_event_engine_prediction": False,
                "dataset_revision": REV,
                "selection_config_sha256": pin,
                "cohort": name,
                "events": events,
                "events_by_class": dict(Counter(row["class"] for row in events)),
            },
        )
    return scopes, rows


def decode(payload, expected, tmp):
    check(1 <= expected <= 63, "Frame count outside bounded review")
    path = tmp / "current.mp4"
    path.write_bytes(payload)
    cap = cv2.VideoCapture(str(path))
    frames = []
    try:
        for _ in range(expected):
            okay, frame = cap.read()
            check(okay, "Early decode EOF")
            frames.append(cv2.resize(frame, (112, 112), interpolation=cv2.INTER_AREA))
        check(not cap.read()[0], "Decode exceeds accepted frame count")
        return frames
    finally:
        cap.release()
        path.unlink()


def caption(img, label, x, y, color=(255, 255, 255)):
    cv2.putText(img, label, (x, y), cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1, cv2.LINE_AA)


def render_strip(view, coverage, point, label):
    chosen = coverage["endpoints"]["original"]
    if chosen:
        middle = sampled(len(chosen), 4)
        indices = [chosen[k] for k in middle]
        context = [max(0, chosen[0] - 1), *indices, min(len(view) - 1, chosen[-1] + 1)]
    else:
        context = sampled(len(view), 6)
    strip = np.full((143, 680, 3), 32, dtype=np.uint8)
    caption(strip, label, 4, 14)
    for i, index in enumerate(context):
        tile = view[index].copy()
        if point is not None and index in chosen:
            coords = tuple(round(point[axis] * 111) for axis in ("x", "y"))
            cv2.drawMarker(tile, coords, (0, 224, 255), cv2.MARKER_CROSS, 9, 1)
        offset = i * 113
        strip[21:133, offset : offset + 112] = tile
        roles = (
            ("i" if index in chosen else "-")
            + ("8" if index in coverage["sample_indices"]["8"] else "-")
            + ("s" if index in coverage["sample_indices"]["16"] else "-")
        )
        caption(strip, f"f{index} {roles}", offset + 2, 142)
    return strip


def summarize(rows):
    result = {}
    for cls in CLASSES:
        items = [row for row in rows if row["class"] == cls]
        result[cls] = {
            convention: {
                name: {
                    "views_with_event_frames": sum(
                        bool(row["views"][rank][convention][name])
                        for rank in RANKS
                        for row in items
                    ),
                    "both_views": sum(
                        all(row["views"][rank][convention][name] for rank in RANKS) for row in items
                    ),
                    "any_view": sum(
                        any(row["views"][rank][convention][name] for rank in RANKS) for row in items
                    ),
                    "total_events": len(items),
                }
                for name in ("original", "8", "16")
            }
            for convention in ("endpoints", "left")
        }
    return result


def review(report, src, pin, scopes, rows):
    by_class = {cls: [] for cls in CLASSES}
    for key in sorted(scopes["FITTING_POOL"]):
        for row in rows[key]:
            by_class[row["class"]].append(row)
    check(len(by_class["touch"]) == 50, "Unexpected Touch fitting support")
    matching = match_examples(by_class)
    cohort = [row for group in matching for row in group.values()]
    by_key = {}
    for row in cohort:
        by_key.setdefault(row["sample_id"], []).append(row)
    source = RetailActionSource(
        Path("D:/RetailAction"),
        CANONICAL / "reports/generated/ra-02-retailaction/data/retailaction.sqlite3",
        src["archives"],
        src["index"],
    )
    directory = report / "ANNOTATION_PANELS"
    directory.mkdir(exist_ok=False)
    rendered = {}
    with TemporaryDirectory(dir=directory, prefix="clip-") as scratch:
        for key, events in sorted(by_key.items()):
            inspection = source.inspect_sample("train", key)
            checked = event_rows(inspection)
            pair = source.read_pair("train", key)
            for row in events:
                check(checked[row["annotation_ordinal"]] == row, f"Raw annotation differs {key}")
                row["views"] = {}
            for rank in RANKS:
                view = inspection["views"][rank]
                check(view["video_available"], f"Missing encoded {key}/{rank}")
                n = view["frames"]
                frames = decode(pair[rank], n, Path(scratch))
                for row in events:
                    mapping = {
                        "sample_indices": {str(nsample): sampled(n, nsample) for nsample in (8, 16)}
                    }
                    mapping.update(
                        decoded_frames=n,
                        media_sha256=view["video_sha256"],
                        timestamp_status=view["frame_timestamps_status"],
                    )
                    for name in ("endpoints", "left"):
                        original = membership(row["start"], row["end"], n, name)
                        mapping[name] = {"original": original}
                        for nsample, selection in mapping["sample_indices"].items():
                            mapping[name][nsample] = [i for i in original if i in selection]
                    row["views"][rank] = mapping
                    line = f"{row['class']} {key} #{row['annotation_ordinal']} {rank} u=[{row['start']:.3f},{row['end']:.3f}) N={n}"
                    rendered[row["event_key"], rank] = render_strip(
                        frames, mapping, row["contact_by_rank"].get(rank), line
                    )
    for cls in CLASSES:
        events = [group[cls] for group in matching]
        for offset in range(0, len(events), 5):
            batch = events[offset : offset + 5]
            panel = np.vstack(
                [np.hstack([rendered[row["event_key"], rank] for rank in RANKS]) for row in batch]
            )
            name = f"{cls}-{offset // 5 + 1:02}.jpg"
            okay, encoded = cv2.imencode(".jpg", panel)
            check(okay, "Cannot encode panel")
            (directory / name).write_bytes(encoded.tobytes())
            for row in batch:
                row["annotation_review_status"] = "PANEL_READY"
                row["panel"] = f"ANNOTATION_PANELS/{name}"
    inventory = {
        "asset_class": "real",
        "revision": REV,
        "config_sha256": pin,
        "scope": "FITTING_ONLY; bounded 50 Touch and matched 50 Take/50 Put events",
        "test_used": False,
        "validation_used": False,
        "distinct_decoded_pairs": len(by_key),
        "distinct_decoded_views": len(by_key) * 2,
        "matching": matching,
        "conditional_frame_coverage": summarize(cohort),
    }
    write(report / "TOUCH_SUPPORT_INVENTORY.json", inventory)
    write(report / "FRAME_SAMPLING_COVERAGE.json", inventory["conditional_frame_coverage"])
    print(json.dumps({"decoded_pairs": len(by_key), "events": len(cohort), "confighash": pin}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("freeze", "manifest", "review"))
    parser.add_argument("--report", type=Path, default=DEFAULT)
    parser.add_argument("--config-sha")
    opt = parser.parse_args()
    if opt.command == "freeze":
        opt.report.mkdir(parents=True, exist_ok=True)
        file = opt.report / "REVIEW_CONFIG.json"
        write(file, config())
        print(sha(file))
    else:
        src = check_pin(opt.report, opt.config_sha)
        if opt.command == "manifest":
            oracles(opt.report, src, opt.config_sha)
        else:
            scopes, rows = load_events(src)
            review(opt.report, src, opt.config_sha, scopes, rows)


if __name__ == "__main__":
    main()
