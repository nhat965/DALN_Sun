"""Exploratory category transfer, separate from the fixed device-held-out benchmark."""
from __future__ import annotations

import json
from pathlib import Path
import pickle
import sys
from time import perf_counter, process_time
from zipfile import ZipFile

import numpy as np
import PIL
import psutil
import scipy
import sklearn
from scipy.ndimage import gaussian_laplace, maximum_filter
from sklearn.ensemble import ExtraTreesRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from packages.dataset_manifest.inventory import require
from packages.dataset_manifest.inventory_shelf import PIN, SPEC, verified, validate_directory
from packages.dataset_manifest.spatial_outputs import encode_json, publish
from .inventory_shelf import parse_name, parse_points, image_bytes, digest
from .shelf_count_audit import CONFIG, Sample, breakdown, contract, error, partition, stats
from .shelf_appearance import features

FOLLOW = CONFIG.with_name("spatial-agrishelf-transfer-v1.json")


def scale_summary(rgb):
    """Aggregate texture features only. Never emit or match localized detections."""
    pixel = np.frombuffer(rgb, dtype=np.uint8).reshape(128, 128, 3).astype(np.float32)
    y = pixel @ np.array([.299, .587, .114], np.float32)
    values = []
    for sigma in [1.5, 3., 5., 8., 12.]:
        response = abs(gaussian_laplace(y, sigma)*sigma**2)
        peaks = response == maximum_filter(response, size=2*int(sigma)+1)
        values.extend(np.percentile(response, [25, 50, 75, 90, 95, 99]))
        values.extend([np.mean(peaks & (response > t)) for t in [4., 8., 16., 32.]])
    return np.array(values, dtype=np.float32)


def prepare(source, cfg):
    from collections import defaultdict
    require(PIL.__version__ == "13.0.0" and cfg["sourceManifestSha256"] == PIN
            and cfg["revision"] == SPEC["revision"] and cfg["license"] == SPEC["license"], "SHELF_REVISION")
    rows, extra, timing = [], {}, []
    groups = defaultdict(lambda: defaultdict(list))
    with ZipFile(source) as archive:
        validate_directory(archive.infolist())
        for item in archive.infolist():
            parsed = parse_name(item.filename)
            if parsed:
                groups[parsed[0]][parsed[1]].append(item)
        for key, group in sorted(groups.items()):
            if not group["text"] or len(group["frame"]) != 1:
                continue
            pts, invalid = parse_points(archive.read(group["text"][0]))
            if invalid:
                continue
            rgb = image_bytes(archive.read(group["frame"][0]), 128)
            profile = features(rgb)
            start = perf_counter()
            extra[profile.sha] = scale_summary(rgb)
            timing.append(1000*(perf_counter()-start))
            rows.append(Sample(*key[:2], profile, len(pts), digest(encode_json(sorted(pts))), None))
    require(len(rows) == cfg["validPairs"] and sum(r.count for r in rows) == cfg["expectedPoints"], "PAIRING")
    eligible, groups = partition(rows, cfg["grouping"])
    require(groups["eligible"] == 2314, "BENCHMARK_PARTITION")
    return eligible, np.stack([extra[r.appearance.sha] for r in eligible]), stats(timing)


def split(rows, category):
    test = np.array([r.category == category for r in rows])
    blocked = {s.component for s in rows if s.category == category}
    train = np.array([s.component not in blocked for s in rows])
    require(train.any() and test.any() and not np.any(train & test)
            and not {r.component for r in rows if r.category == category}.intersection(
                rows[i].component for i in np.flatnonzero(train)), "DUPLICATE_LEAKAGE")
    return train, test


def assignment(items, mask):
    selected = [row.appearance.sha for row, use in zip(items, mask, strict=True) if use]
    return digest(encode_json(sorted(selected)))


def paired_error(items, y, predictions, baseline):
    """Resample duplicate groups together. Conditional on these seven trained folds."""
    change = abs(predictions-y)-abs(baseline-y)
    _, labels = np.unique([s.component for s in items], return_inverse=True)
    sums = np.bincount(labels, weights=change)
    counts = np.bincount(labels)
    rng = np.random.default_rng(37)
    estimates = []
    for _ in range(20):
        sample = rng.integers(0, len(sums), (100, len(sums)))
        estimates.extend(sums[sample].sum(axis=1)/counts[sample].sum(axis=1))
    low, high = np.percentile(estimates, (2.5, 97.5))
    return dict(groups=len(sums), maeDeltaVsMedian=float(np.mean(change)), lower=float(low), upper=float(high))


def evaluate(items, extra, cfg, methods):
    x = np.stack([s.appearance.vector for s in items])
    y = np.array([s.count for s in items])
    devices = np.array([s.device for s in items])
    combined = np.column_stack([x, extra])
    scored = {k: np.full(len(y), np.nan) for k in methods}
    result = []
    for category in sorted({s.category for s in items}):
        train, test = split(items, category)
        estimates = {}
        for key in methods:
            start = perf_counter()
            if key == "TRAIN_MEDIAN":
                pred = np.full(test.sum(), np.median(y[train]))
                size = 8
                ms = None
            else:
                matrix = combined if key == "SCALE_SPACE_EXTRA_TREES" else x
                if key == "PIXEL_RIDGE":
                    model = make_pipeline(StandardScaler(), Ridge(alpha=cfg["ridgeAlpha"]))
                elif key in {"SCALE_SPACE_EXTRA_TREES", "PIXEL_EXTRA_TREES"}:
                    model = ExtraTreesRegressor(**cfg["extraTrees"])
                else:
                    raise ValueError("METHOD")
                model.fit(matrix[train], y[train])
                size = len(pickle.dumps(model, protocol=5))
                ready = perf_counter()
                pred = np.maximum(model.predict(matrix[test]), 0)
                ms = 1000*(perf_counter()-ready)
            require(np.isnan(scored[key][test]).all(), "DUPLICATE_SCORE")
            scored[key][test] = pred
            estimates[key] = dict(**error(y[test], pred), zero=int(np.sum(pred == 0)), modelBytes=size,
                                  batchMs=ms, totalMs=(perf_counter()-start)*1000)
        result.append(dict(heldOut=category, test=int(test.sum()), train=int(train.sum()),
                           trainSHA=assignment(items, train), testSHA=assignment(items, test),
                           purgedSHA=assignment(items, ~(test | train)),
                           purged=int((~(train | test)).sum()), methods=estimates))
    summary = {}
    for k, pred in scored.items():
        require(np.isfinite(pred).all(), "MISSING_SCORE")
        summary[k] = dict(**breakdown(items, pred, cfg), zero=int(np.sum(pred == 0)),
                          paired=paired_error(items, y, pred, scored["TRAIN_MEDIAN"]), byDevice={
            d: error(y[devices == d], pred[devices == d]) for d in sorted(set(devices.tolist()))})
    return result, summary


def main():
    start, cpu = perf_counter(), process_time()
    cfg, follow = json.loads(CONFIG.read_bytes()), json.loads(FOLLOW.read_bytes())
    source = contract()
    rows, extra, timing = prepare(verified(), cfg)
    folds, results = evaluate(rows, extra, cfg["evaluation"], follow["methods"])
    src = Path(__file__).resolve()
    files = (CONFIG, FOLLOW, src, src.with_name("shelf_count_audit.py"), src.with_name("shelf_appearance.py"),
             src.with_name("inventory_shelf.py"), src.parents[1]/"dataset_manifest/inventory_shelf.py")
    report = dict(schemaVersion=follow["schemaVersion"], contract=source, releaseState="RESEARCH_ONLY", binding="UNBOUND",
                  sourceMode="real", attribution=SPEC["attribution"], license=SPEC["license"],
                  evidenceStatus="ANNOTATION_REVIEW_ONLY", physicalValidation="NOT_EVALUATED",
                  uncertainty="Exploratory paired MAE minus training median. 2000 resamples of component groups, "
                              "seed 37, percentile 95% interval conditional on fixed folds. Not new-store uncertainty.",
                  partitionHash="Sorted decoded RGB SHA-256 list per role, compact UTF-8 JSON and final LF.",
                  scope="Annotation counts only. Exploratory cross-category transfer. No real-time availability.",
                  code={p.relative_to(src.parents[2]).as_posix(): digest(p.read_bytes().replace(b"\r\n", b"\n"))
                        for p in files},
                  folds=folds, pooled=results, additionalFeatureMs=timing,
                  runtime=dict(python=sys.version.split()[0], numpy=np.__version__, scipy=scipy.__version__,
                               sklearn=sklearn.__version__, pillow=PIL.__version__, psutil=psutil.__version__,
                               wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                               peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None)))
    print(json.dumps({k: [m["mae"], m["rmse"], m["bias"], m["zero"]] for k, m in results.items()}))
    print(json.dumps(publish({"agrishelf-category.json": encode_json(report, pretty=True)})))


if __name__ == "__main__":
    main()
