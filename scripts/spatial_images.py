"""Measure free image registration separately from stereo and publisher pose diagnostics."""
from __future__ import annotations

import argparse
from itertools import combinations
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil
from scipy.spatial import cKDTree

from packages.dataset_manifest.spatial_outputs import publish, encode_json
from packages.dataset_manifest.spatial_site import Site03
from packages.dataset_manifest.spatial_stills import single_time, load_stills
from packages.shopmap.affine_sfm import IMAGE_STUDY
from packages.shopmap.capture import ROOT, digest, protocol, require
from packages.shopmap.experiment import capture_report
from packages.shopmap.repeatability import score_pose, relative_pose
from packages.shopmap.rig_evaluation import evaluation_pairs, agreement
from packages.shopmap.rig_pose import relative
from packages.shopmap.review_export import gltf, svg


def additional(site, data):
    times = data["additionalEvaluation"]
    require(len(times) == len(set(times)) == 4 and not set(times).intersection(data["exclude"] + data["fit"])
            and all(type(t) is int and t//125 == i for i, t in enumerate(times)), "EXAMPLE_SPLIT")
    frames = []
    for i, spec in enumerate(site.doc["cameras"]):
        views, _ = site._decode(spec, i, False, times)
        frames.extend(views)
    require(len(frames) == 24 and len({digest(v.gray.tobytes()) for v in frames}) == 24, "EXAMPLE_HELD_RASTERS")
    return frames


def exclusion(groups, size):
    masks = []
    for i in range(size):
        inputs = [xy[:, :2] if a == i else xy[:, 2:] for bank in groups for (a, b), xy in bank.items()
                  if i in (a, b)]
        masks.append(cKDTree(np.vstack(inputs)))
    return masks


def evaluate(views, parents, masks, pairs, solution, cfg, *, all_slots=False):
    rows = []
    by_image = {c["imageId"]: np.asarray(c["worldToCamera"]) for c in solution["cameras"]}
    for i, j in combinations(range(len(views)), 2):
        first, second = views[i], views[j]
        a, b = by_image.get(first.image_id), by_image.get(second.image_id)
        ref = relative_pose(parents[i], parents[j])
        x, y = (np.vstack([pair[k] for pair in pairs[i, j]]) for k in (1, 2))
        separate = (masks[i].query(x)[0] > 4) & (masks[j].query(y)[0] > 4)

        def compare(u, v, pose):
            return dict(all=score_pose(u, v, pose, x, y, cfg),
                        separated=score_pose(u, v, pose, x[separate], y[separate], cfg))

        rows.append(dict(ids=[first.image_id, second.image_id], reference=compare(parents[i], parents[j], ref),
                         candidate=None if a is None or b is None else compare(first, second, relative(a, b))))
    # Keep denominators even when the graph contains isolated cameras.
    stats = agreement(rows)
    for group in ("all", "separated"):
        stats[group]["allSlots"] = sum(r["reference"][group]["symmetricEpipolarPx"]["n"] for r in rows)
        stats[group]["positive"] = sum(r["candidate"][group]["positive"] for r in rows if r["candidate"])
        stats[group]["referenceAllSlots"] = sum(r["reference"][group]["accepted"] for r in rows)
    return dict(agreement=stats, pairs=rows if all_slots else [r for r in rows if r["candidate"]])


def experiment(source, shopmap, save):
    start, cpu = perf_counter(), process_time()
    plan = json.loads(IMAGE_STUDY.read_bytes())
    cfg = protocol()
    cv2.setNumThreads(cfg["selection"]["threads"])
    site = Site03(source, shopmap)
    first, raw = single_time(site)
    results, groups, files = {}, [], {}
    for mode, supplied in [("estimated", False), ("rectified", True)]:
        views, intake = load_stills(first, raw, supplied)
        require(all(v.reference_e is None for v in views), "POSE_LEAKAGE")
        controls = {}
        report, traces, review = capture_report(views, cfg, intake, affine=plan["candidate"], controls=controls)
        require(report["uniqueImages"] == len(first), "EXAMPLE_FIT_DENOMINATOR")
        groups.extend(controls.values())
        results[mode] = report, traces, views
        if review:
            files[mode+"-review.json"] = encode_json(review)
            files[mode+".gltf"] = encode_json(gltf(review))
            files[mode+".svg"] = svg(review)
        print(mode, {method: s["prefixes"][0]["registeredCameras"]
                     for method, s in report["candidates"].items()}, flush=True)
    masks = exclusion(groups, len(first))
    held = additional(site, plan["data"])
    checks = evaluation_pairs(first, held, cfg["matching"])
    sections = {}
    for mode, (report, traces, views) in results.items():
        metrics = {}
        for method, trace in traces.items():
            solution = trace["solutions"][0]
            metrics[method] = evaluate(views, first, masks, checks, solution, cfg["matching"])
            metrics[method]["fit"] = report["candidates"][method]
        sections[mode] = dict(selected=report["selected"], intake=report["intake"], methods=metrics,
                              assumedK=views[0].k.tolist(), geometryVersion=report.get("geometryVersion"))
    mem = psutil.Process().memory_info()
    result = dict(schemaVersion=plan["schemaVersion"], releaseState="RESEARCH_ONLY", scope=cfg["scope"],
                  protocolLF=digest(IMAGE_STUDY.read_bytes().replace(b"\r\n", b"\n")), sourceMode="real",
                  evidenceStatus="MAP_ONLY", physicalAccuracy=None, scaleVerified=False, bindingStatus="UNBOUND",
                  fit=plan["data"]["fit"], evaluate=plan["data"]["additionalEvaluation"],
                  sourceChecksums={v.image_id: v.source_hash for v in first+held},
                  inputs=len(first), evaluationInputs=len(held), limits=plan["limits"], results=sections,
                  artifacts={n: dict(sha256=digest(b), bytes=len(b)) for n, b in files.items()},
                  runtime=dict(cpuSeconds=process_time()-cpu, wallSeconds=perf_counter()-start,
                               peakRSS=getattr(mem, "peak_wset", None), rss=mem.rss, opencv=cv2.__version__,
                               parallelism=cv2.getNumThreads(), inputPath=site.metrics["inputPath"]))
    files["image-only.json"] = encode_json(result, pretty=True)
    if save:
        print(json.dumps(publish(files)))
    print(result["runtime"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    experiment(args.source, args.shopmap, not args.no_save)
