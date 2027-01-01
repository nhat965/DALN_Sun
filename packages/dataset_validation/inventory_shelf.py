"""Validate AgriShelf inside the verified ZIP. Expose only the reviewed produce-only examples."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from contextlib import closing
import hashlib
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import sqlite3
import statistics
import tempfile
import time
from zipfile import ZipFile

import psutil

from packages.dataset_manifest.freshretail import require, sha
from packages.dataset_manifest.inventory import guard, reserve, study_root
from packages.dataset_manifest.inventory_shelf import MANIFEST, PIN, SPEC, prepare, validate_directory, verified
from .inventory_index import checked_artifact, install_database, publish

REVIEW = MANIFEST.with_name("inventory-agrishelf-examples-v1.json")
REVIEW_SHA = "4e0a907e16e1e85b0a0dcd1e07888c6dc2dac30bcd6c1c6dbf9053d244de55e8"
NAME = "agrishelf"
CATEGORIES = {"Apples": "Apple", "Cucumbers": "Cucumber", "Peppers": "Pepper",
              "Oranges": "Orange", "Potatos": "Potato", "Onions": "Onion", "Pears": "Pear"}


def contract():
    require(sha(MANIFEST) == PIN and sha(REVIEW) == REVIEW_SHA, "Unreviewed image source")
    return dict(schema="inventory.shelf.review.1", manifest=PIN, selection=REVIEW_SHA, revision=SPEC["revision"],
                source=SPEC["file"]["sha256"], transformation=sha(Path(__file__)), decoder="Pillow 13.0.0",
                configuration=dict(side=128, order="xy", origin="top-left", binding="UNBOUND"))


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def parse_name(name):
    if name.startswith("__MACOSX/") or name.endswith("/") or PurePosixPath(name).name == ".DS_Store":
        return None
    root, subset, device, group, filename = name.split("/")
    path = PurePosixPath(filename)
    require(root == "AgriShelf " and subset in {"Labeled", "Unlabeled"} and
            device in {"IntelSense", "Smartphone"} and path.suffix in {".txt", ".png", ".jpg"},
            "Unexpected dataset layout")
    noun = group.strip().removesuffix(" Centroids").removesuffix(" centroid")
    category = CATEGORIES.get(noun, noun)
    # Remove only documented derivatives. Never pair by sequence number across categories or devices.
    stem = re.sub(r"(_centroids|_resized|_with_boxes)+$", "", path.stem)
    role = ("text" if path.suffix == ".txt" else "unlabeled" if subset == "Unlabeled" else
            "overlay" if path.stem.endswith("_with_boxes") else "frame")
    return (device, category, stem), role


def parse_points(raw):
    """An invalid line disqualifies the whole file. Blank separators do not indicate a gap."""
    points = []
    for line in raw.decode("utf-8-sig").splitlines():
        if not line.strip():
            continue
        if not re.fullmatch(r"\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*", line):
            return None, "malformed"
        points.append(tuple(map(int, line.split(","))))
    if not points:
        return None, "empty"
    if any(q >= 128 for point in points for q in point):
        return None, "outside"
    if len(points) != len(set(points)):
        return None, "repeated"
    require(len(points) <= 128, "Too many labels for the registered release")
    return points, None


def image_bytes(raw, side):
    from PIL import Image
    with Image.open(BytesIO(raw), formats=["PNG", "JPEG"]) as image:
        require(image.size == (side, side) and getattr(image, "n_frames", 1) == 1, "Unexpected dimensions")
        # Only decoded RGB values. No EXIF, names, filesystem paths or source files go to the reader.
        return image.convert("RGB").tobytes()


def marker_check(rgb, overlay, points):
    """Check agreement with the publisher's rendered red dots. This does not assess the produce."""
    def present(x, y):
        i = (y*128+x)*3
        r, g, b = overlay[i:i+3]
        return r >= 150 and r - max(g, b) >= 70 and sum(abs(overlay[j]-rgb[j]) for j in range(i, i+3)) >= 36
    return dict(companions=1, points=len(points), xy=sum(present(x, y) for x, y in points),
                transposed=sum(present(y, x) for x, y in points))


def review(archive):
    import PIL
    require(PIL.__version__ == "13.0.0", "Install requirements/inventory-shelf.lock.txt")
    directory = validate_directory(archive.infolist())
    grouped = defaultdict(lambda: defaultdict(list))
    members = Counter()
    split = Counter()
    pixels = defaultdict(Counter)
    annotations = defaultdict(set)
    frames = {}
    reasons, probes = Counter(), Counter()
    counts = defaultdict(list)
    selected = json.loads(REVIEW.read_bytes())["examples"]
    whitelist = {(r["source"], r["category"], r["stem"]): r for r in selected}
    require(len(whitelist) == len(selected) == 14, "Selection changed")
    for item in archive.infolist():
        guard()
        parsed = parse_name(item.filename)
        if parsed is None:
            members["ignored"] += 1
            continue
        key, role = parsed
        members[role] += 1
        grouped[key][role].append(item)
        # CRC check on every content member. Never extract a member to the filesystem.
        raw = archive.read(item)
        require(len(raw) == item.file_size, "Size mismatch")
        if role == "text":
            continue
        if not raw and role == "unlabeled":
            members["emptyUnlabeled"] += 1
            continue
        side = 512 if role == "unlabeled" and key[0] == "Smartphone" else 128
        rgb = image_bytes(raw, side)
        split[f"{role}:{key[0]}:{side}"] += 1
        if role != "overlay":
            pixels[role][digest(rgb)] += 1
    examples = []
    for key, group in sorted(grouped.items()):
        guard()
        if not group["text"]:
            members["framesWithoutText"] += len(group["frame"])
            continue
        require(len(group["text"]) == 1, "Ambiguous label file")
        if len(group["frame"]) != 1:
            reasons["ambiguousFrame" if group["frame"] else "noFrame"] += 1
            continue
        text = archive.read(group["text"][0])
        points, invalid = parse_points(text)
        if invalid:
            reasons[invalid] += 1
            continue
        frame = archive.read(group["frame"][0])
        rgb = image_bytes(frame, 128)
        signature = digest(rgb)
        ref = digest(json.dumps(points, separators=(",", ":")).encode())
        annotations[signature].add(tuple(sorted(points)))
        frames[key] = signature
        counts[key[:2]].append(len(points))
        if len(group["overlay"]) == 1:
            companion = image_bytes(archive.read(group["overlay"][0]), 128)
            probes.update(marker_check(rgb, companion, points))
        if key in whitelist:
            row = whitelist[key]
            require(row["textSha256"] == digest(text) and row["frameSha256"] == digest(frame)
                    and row["rgbSha256"] == signature and row["pointsSha256"] == ref,
                    "Reviewed pixels or coordinates changed")
            examples.append((row["id"], rgb, json.dumps(points, separators=(",", ":"))))
    require(len(examples) == len(whitelist) and len(frames)+sum(reasons.values()) == members["text"],
            "Unaccounted annotation")
    disputed = {k for k, values in annotations.items() if len(values) > 1}
    require(not disputed.intersection(x["rgbSha256"] for x in selected), "Disputed labels in reviewed subset")
    summary = dict(**directory, members=dict(members), decoded=dict(split), validPairs=len(frames),
                   excluded=dict(reasons), points=sum(sum(v) for v in counts.values()),
                   uniqueRgb=len(annotations), conflictingRgb=len(disputed),
                   uncontestedRgb=len(annotations)-len(disputed),
                   repeatedFrames=len(frames)-len(annotations),
                   labeledAlsoUnlabeled=sum(v in pixels["unlabeled"] for v in frames.values()),
                   sameNameAlsoUnlabeled=sum(bool(grouped[k]["unlabeled"]) for k in frames),
                   allDistinctUnlabeled=len(pixels["unlabeled"]), allDistinctFrames=len(pixels["frame"]),
                   markerProbe=dict(probes), reviewed=len(examples),
                   groups=[dict(source=k[0], category=k[1], pairs=len(v), points=sum(v), median=statistics.median(v),
                                minimum=min(v), maximum=max(v)) for k, v in sorted(counts.items())])
    return summary, examples


def build():
    start, cpu = time.perf_counter(), time.process_time()
    root = study_root()
    reserve(12_000_000)
    source, expected = verified(), contract()
    try:
        doc, path = checked_artifact(root, NAME, {"contract": expected})
        reused = True
    except (ValueError, OSError, KeyError, TypeError, sqlite3.Error):
        with ZipFile(source) as archive:
            summary, rows = review(archive)
        doc = dict(contract=expected, summary=summary)
        require(len(json.dumps(doc)) <= 15_000 and contract() == expected, "Changed review")
        with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
            staging = Path(tmp.name)
        with closing(sqlite3.connect(staging)) as db:
            db.executescript("""
                PRAGMA max_page_count=1024;
                CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
                CREATE TABLE examples(id TEXT PRIMARY KEY, rgb BLOB NOT NULL, points TEXT NOT NULL) STRICT, WITHOUT ROWID;
            """)
            db.executemany("INSERT INTO examples VALUES(?,?,?)", rows)
            db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(doc),))
            db.commit()
            require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid review index")
        doc, path = install_database(staging, NAME, doc)
        publish(root/(NAME+".json"), doc)
        reused = False
    result = dict(source=SPEC["source"], attribution=SPEC["attribution"], license=SPEC["license"], contract=expected,
                  status="RESEARCH_ONLY", evidence="PUBLIC_RESEARCH_DATA", binding="UNBOUND",
                  limitations=SPEC["scope"], index=doc["sha256"], summary=doc["summary"], bytes=path.stat().st_size,
                  markerDefinition="At the stated pixel in a single publisher overlay, R>=150, R-max(G,B)>=70 and "
                                   "L1 RGB difference from plain frame >=36. Compare x,y to y,x as a diagnostic. "
                                   "Does not measure object, count or model accuracy.",
                  population="One unambiguous 128px image per complete nonempty text file, no repeated points. "
                             "Counts include repeated images. Identical RGB pixels do not imply independent views. "
                             "Roles identified by camera group, produce group and exact filename stem after suffixes.",
                  performance=dict(reused=reused, wallSeconds=time.perf_counter()-start,
                                   cpuSeconds=time.process_time()-cpu,
                                   peakRss=getattr(psutil.Process().memory_info(), "peak_wset", None)))
    publish(root/"agrishelf-study.json", result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("task", choices=["prepare", "build"])
    parser.add_argument("--resume", nargs=2, metavar=("BASENAME", "PREFIX_SHA256"))
    options = parser.parse_args()
    require(not options.resume or options.task == "prepare", "Only an acquisition may resume")
    print(json.dumps(prepare(options.resume) if options.task == "prepare" else build(), indent=2))
