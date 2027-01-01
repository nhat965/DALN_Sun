"""Scalar count transfer for offline annotation QA only. No model persistence, detector, SKU or stock inference."""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
import hashlib
import json
import pickle
from pathlib import Path
import sys
from time import perf_counter, process_time
from zipfile import ZipFile

import numpy as np
import PIL
import psutil
import scipy
import sklearn
from sklearn.ensemble import ExtraTreesRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from packages.dataset_manifest.inventory import guard, require
from packages.dataset_manifest.inventory_shelf import MANIFEST, PIN, SPEC, verified, validate_directory
from packages.dataset_manifest.spatial_outputs import encode_json, publish
from . import shelf_appearance
from .inventory_shelf import REVIEW, contract, digest, parse_name, parse_points, image_bytes, marker_check

CONFIG = MANIFEST.with_name("spatial-agrishelf-audit-v1.json")


@dataclass
class Sample:
    device: str
    category: str
    appearance: shelf_appearance.Appearance
    count: int
    annotation: str
    example: str | None
    component: int = -1


def stats(numbers):
    a = np.asarray(numbers, dtype=float)
    return dict(n=len(a), mean=float(a.mean()) if len(a) else None,
                **{name: float(np.percentile(a, p)) if len(a) else None for name, p in
                   (("min", 0), ("p25", 25), ("p50", 50), ("p75", 75), ("p95", 95), ("p99", 99), ("max", 100))})


def scan(source, cfg):
    """Validate pairing and metadata using the existing, byte-pinned parser and ZIP gate."""
    require(PIL.__version__ == "13.0.0" and cfg["sourceManifestSha256"] == PIN
            and cfg["revision"] == SPEC["revision"] and cfg["license"] == SPEC["license"], "SHELF_REVISION")
    reviewed = {(e["source"], e["category"], e["stem"]): e for e in json.loads(REVIEW.read_bytes())["examples"]}
    groups = defaultdict(lambda: defaultdict(list))
    samples = []
    invalid, overlays, load = Counter(), Counter(), []
    with ZipFile(source) as archive:
        directory = validate_directory(archive.infolist())
        for item in archive.infolist():
            parsed = parse_name(item.filename)
            if parsed:
                key, role = parsed
                groups[key][role].append(item)
        for key, files in sorted(groups.items()):
            guard()
            if not files["text"]:
                continue
            require(len(files["text"]) == 1, "MULTIPLE_LABELS")
            if len(files["frame"]) != 1:
                invalid["ambiguousFrame" if files["frame"] else "noFrame"] += 1
                continue
            text = archive.read(files["text"][0])
            points, reason = parse_points(text)
            if reason:
                invalid[reason] += 1
                continue
            started = perf_counter()
            raw = archive.read(files["frame"][0])
            rgb = image_bytes(raw, 128)
            load.append((perf_counter()-started)*1000)
            # Always produce features before reading a companion image. No path, class or label argument.
            item = shelf_appearance.features(rgb)
            if len(files["overlay"]) == 1:
                overlay = image_bytes(archive.read(files["overlay"][0]), 128)
                overlays.update(marker_check(rgb, overlay, points))
            record = reviewed.get(key)
            if record:
                require((digest(raw), item.sha, digest(text)) == (
                    record["frameSha256"], record["rgbSha256"], record["textSha256"]), "REVIEW_SELECTION")
            samples.append(Sample(key[0], key[1], item, len(points), digest(encode_json(sorted(points))),
                                  record["id"] if record else None))
    require(len(samples) == cfg["validPairs"] and sum(s.count for s in samples) == cfg["expectedPoints"]
            and sum(invalid.values()) == 136 and sum(bool(s.example) for s in samples) == len(reviewed), "ANNOTATION_TOTALS")
    categories = []
    for device, category in sorted({(s.device, s.category) for s in samples}):
        items = [s.count for s in samples if (s.device, s.category) == (device, category)]
        categories.append(dict(device=device, category=category, counts=stats(items), points=sum(items)))
    summary = dict(directory=directory, validPairs=len(samples), excluded=dict(invalid), pointTotal=sum(s.count for s in samples),
                   coverage=len(samples)/(len(samples)+sum(invalid.values())), agreementWithRenderedMarkers=dict(overlays),
                   imageResolution=[128, 128], imageLoadMs=stats(load), featureMs=stats([s.appearance.ms for s in samples]),
                   featureCount=len(samples[0].appearance.vector), categoryGroups=categories,
                   countHistogram=dict(sorted(Counter(s.count for s in samples).items())), countDistribution=stats(
                       [s.count for s in samples]), pointsPer10000Pixels=stats([s.count*10000/16384 for s in samples]),
                   quality={k: stats([s.appearance.quality[k] for s in samples]) for k in samples[0].appearance.quality})
    return samples, summary


def partition(samples, cfg):
    components, summary = shelf_appearance.duplicate_components([s.appearance for s in samples], cfg)
    sources = defaultdict(set)
    annotations = defaultdict(set)
    counts = Counter()
    for s, comp in zip(samples, components, strict=True):
        s.component = comp
        sources[comp].add(s.device)
        annotations[s.appearance.sha].add((s.annotation, s.category, s.count))
        counts[comp] += 1
    disputed = {pin for pin, labels in annotations.items() if len(labels) > 1}
    excluded, unique = Counter(), {}
    cross = {key for key, devices in sources.items() if len(devices) > 1}
    for s in samples:
        key = s.appearance.sha
        if s.component in cross:
            excluded["crossDeviceComponent"] += 1
        elif key in disputed:
            excluded["inconsistentAnnotationOrCategory"] += 1
        elif key in unique:
            excluded["duplicateRGB"] += 1
        else:
            unique[key] = s
    summary.update(components=len(sources), groupsWithDuplicates=sum(v > 1 for v in counts.values()),
                   largestGroup=max(counts.values()), exactDistinct=len(annotations), disputedRGB=len(disputed),
                   conflictingCounts=sum(len({v[2] for v in labels}) > 1 for labels in annotations.values()),
                   crossDeviceComponents=len(cross), exclusions=dict(excluded), eligible=len(unique))
    require(sum(excluded.values())+len(unique) == len(samples), "SPLIT_ACCOUNTING")
    return list(unique.values()), summary


def error(y, predictions):
    delta = predictions-y
    positive = y > 0
    if not len(y):
        return dict(n=0, mae=None, rmse=None, bias=None, positiveMapePct=None)
    return dict(n=len(y), mae=float(abs(delta).mean()), rmse=float(np.sqrt(np.mean(delta**2))),
                bias=float(delta.mean()), positiveN=int(positive.sum()),
                positiveMapePct=float((abs(delta[positive])/y[positive]).mean()*100) if positive.any() else None)


def breakdown(rows, estimates, cfg):
    y = np.asarray([r.count for r in rows])
    classes = np.asarray([r.category for r in rows])
    masks = {k: classes == k for k in sorted(set(classes.tolist()))}
    density = {k: (y >= lo) & (y <= hi) for k, (lo, hi) in cfg["groups"].items()}
    return dict(**error(y, estimates), categories={k: error(y[v], estimates[v]) for k, v in masks.items()},
                density={k: error(y[v], estimates[v]) for k, v in density.items()}, occlusion=None)


def transfer(items, device, cfg):
    train = [s for s in items if s.device != device]
    test = [s for s in items if s.device == device]
    require(train and test and not {s.component for s in train}.intersection(s.component for s in test), "SPLIT_LEAK")
    x = np.stack([s.appearance.vector for s in train])
    y = np.array([s.count for s in train])
    z = np.stack([s.appearance.vector for s in test])
    results, predictions = {}, {}
    for method in cfg["methods"]:
        start = perf_counter()
        if method == "TRAIN_MEDIAN":
            center = float(np.median(y))
            predict = lambda a: np.full(len(a), center)
            size = 8
        else:
            if method == "PIXEL_RIDGE":
                model = make_pipeline(StandardScaler(), Ridge(alpha=cfg["ridgeAlpha"]))
            elif method == "PIXEL_EXTRA_TREES":
                model = ExtraTreesRegressor(**cfg["extraTrees"])
            else:
                raise ValueError("UNREGISTERED_METHOD")
            model.fit(x, y)
            predict = model.predict
            size = len(pickle.dumps(model, protocol=5))
        train_ms = 1000*(perf_counter()-start)
        start = perf_counter()
        estimate = np.maximum(0., predict(z))
        elapsed = perf_counter()-start
        latency = []
        for sample in z[:128]:
            start = perf_counter()
            predict(sample[None, :])
            latency.append(1000*(perf_counter()-start))
        require(len(estimate) == len(test) and np.isfinite(estimate).all(), "NONFINITE_PREDICTIONS")
        results[method] = dict(**breakdown(test, estimate, cfg), batchMs=elapsed*1000, batchThroughput=len(test)/elapsed,
                               warmSingleMs=stats(latency), trainAndSerializeMs=train_ms, inMemorySerializedBytes=size)
        predictions[method] = estimate
    identity = lambda group: digest(encode_json(sorted(s.appearance.sha for s in group)))
    out = dict(train=len(train), heldOutDevice=device, test=len(test), trainSHA=identity(train), testSHA=identity(test),
               trainGroups=len({s.component for s in train}), testGroups=len({s.component for s in test}),
               sharedGroups=0, methods=results)
    return out, test, predictions


def audit():
    start, cpu = perf_counter(), process_time()
    config = json.loads(CONFIG.read_bytes())
    spec = contract()
    source = verified()
    rows, summary = scan(source, config)
    eligible, duplicates = partition(rows, config["grouping"])
    folds, scores, examples, heldout = [], defaultdict(list), [], []
    for device in sorted({s.device for s in eligible}):
        result, test, values = transfer(eligible, device, config["evaluation"])
        folds.append(result)
        heldout.extend(test)
        for name, estimates in values.items():
            scores[name].extend(estimates.tolist())
        for i, s in enumerate(test):
            if s.example:
                examples.append(dict(id=s.example, rgbSha256=s.appearance.sha, heldOutDevice=device,
                                     annotated=s.count, estimated={k: float(v[i]) for k, v in values.items()}))
    require(len(folds) == 2 and len(heldout) == len(eligible), "TRANSFER_TOTALS")
    usage = psutil.Process().memory_info()
    return dict(schemaVersion=config["schemaVersion"], contract=spec, sourceMode="real", license=SPEC["license"],
                attribution=SPEC["attribution"], binding="UNBOUND", releaseState="RESEARCH_ONLY",
                evidenceStatus="ANNOTATION_REVIEW_ONLY", physicalValidation="NOT_EVALUATED",
                code={p.name: hashlib.sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
                      for p in (CONFIG, Path(__file__), Path(shelf_appearance.__file__))},
                audit=summary, duplicates=duplicates, transfers=folds, examples=examples,
                pooled={k: breakdown(heldout, np.array(v), config["evaluation"]) for k, v in scores.items()},
                interpretation="RGB-only scalar estimates of annotated centroids. No empty labels, real time, SKU, "
                "business mapping, boxes or masks inferred. No verified sequence or store identity. Transfer is "
                "exploratory. Similar images missed by hashing could still correlate. Nothing is deployed.",
                runtime=dict(python=sys.version.split()[0], numpy=np.__version__, scipy=scipy.__version__,
                             sklearn=sklearn.__version__, pillow=PIL.__version__, psutil=psutil.__version__,
                             peakRSS=getattr(usage, "peak_wset", None), rss=usage.rss,
                             cpuSeconds=process_time()-cpu, wallSeconds=perf_counter()-start))


if __name__ == "__main__":
    report = audit()
    print(json.dumps(dict(valid=report["audit"]["validPairs"], duplicates=report["duplicates"],
                          pooled={k: (m["mae"], m["rmse"], m["bias"]) for k, m in report["pooled"].items()},
                          examples=len(report["examples"]), runtime=report["runtime"])))
    print(json.dumps(publish({"agrishelf-counts.json": encode_json(report, pretty=True)})))
