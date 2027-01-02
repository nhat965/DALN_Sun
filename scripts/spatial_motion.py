"""Reproduce the pinned real-image experiment. Download only with an explicit --fetch."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_public_video import PIN, plan, sample, fetch, SUFFIX
from packages.shopmap.capture import digest, inspect_images, protocol, require
from packages.shopmap.experiment import capture_selection, method_analysis
from packages.shopmap.motion_check import agreement, probes
from packages.shopmap.review_export import build_review, svg, gltf
from packages.shopmap.walk_tracks import settings


def scene(source, views, fit):
    if not fit["points"]:
        return None
    return build_review(dict(datasetId=source["datasetId"], storeId=None, sessionId=source["sessionId"],
                             **({"supportPlane": fit["supportPlane"]} if "supportPlane" in fit else {})),
                        None, dict(displayed=len(fit["points"]), samples=fit["points"], columns=["x", "y", "z"]),
                        fit["cameras"], [source["sourceChecksum"], PIN, source["scope"]] + [v.source_hash for v in views],
                        fit["coordinateFrame"], "RELATIVE_SCALE", fit["calibrationVersion"])


def brief(fit, check):
    out = {key: fit.get(key) for key in ("registeredCameras", "pointCount", "multiViewLandmarks", "status", "usableEdges",
                                         "crossPoseMatches", "eInlierFraction", "pairCounts", "summedStageMs",
                                         "reprojectionPx", "reconstructionMs", "seedImages")}
    out["bundleAdjustment"] = fit["bundleAdjustment"]["status"]
    plane = fit.get("supportPlane")
    out["plane"] = plane["status"] if plane else None
    out["check"] = {k: v for k, v in check.items() if k != "slots"}
    return out


def evaluate(views, middle, inputs, doc, cfg):
    sizes = doc["decode"]["prefixes"]
    photos = inspect_images(views)
    keep = [i for i, row in enumerate(photos) if row["duplicateOf"] is None]
    distinct = [views[i] for i in keep]
    prefixes = [sum(i < n for i in keep) for n in sizes]
    features = {}
    walk = dict(settings(), robustPlane=True)
    methods, traces, _ = method_analysis(distinct, cfg, prefixes, walk=walk, probe_centers=features)
    timing = perf_counter()
    extracted = [np.vstack(group) for group in zip(*features.values(), strict=True)]
    by_pixel = {photos[i]["rasterChecksum"]: points for i, points in zip(keep, extracted, strict=True)}
    checks = probes(views, middle, [by_pixel[row["rasterChecksum"]] for row in photos], doc["assessment"])
    probe_ms = (perf_counter()-timing)*1000
    scores = {}
    for method, trace in traces.items():
        timing = {k: methods[method][k] for k in ("extractionMs", "matchingMs", "poseMs")}
        prefix = []
        for i, n in enumerate(sizes):
            result = trace["solutions"][i]
            evaluation = agreement(views[:n], checks[:n-2], result, cfg["matching"])
            prefix.append(dict(n=n, unique=prefixes[i], **brief(result, evaluation)))
            result["check"] = evaluation
        scores[method] = dict(prefixes=prefix, **timing)
    selected = [capture_selection(traces, index=i)[0] for i in range(len(sizes))]
    winner = selected[-1]
    fit = traces[winner]["solutions"][-1]
    review = scene(inputs, distinct, fit)
    screen = dict(axis="model_unit", method=winner, registered=fit["registeredImages"], graph=fit["graph"],
                  support=fit.get("supportPlane", {}).get("status"), frame=fit["coordinateFrame"],
                  geometryVersion=review["geometryVersion"] if review else None,
                  calibrationVersion=fit.get("calibrationVersion"), status=fit["status"])
    quality = [{k: photo[k] for k in ("imageId", "frame", "duplicateOf", "laplacianVariance", "edgeFraction",
                                       "clippedDark", "clippedLight", "flags")} for photo in photos]
    public = dict(source=inputs, selection=selected, scores=scores, screen=screen, quality=quality,
                  solverIds=[v.image_id for v in distinct], probeMs=probe_ms)
    return public, traces, review


def run(ids, save):
    start, cpu = perf_counter(), process_time()
    cfg, doc = protocol(), plan()
    cv2.setNumThreads(cfg["selection"]["threads"])
    summary = dict(schemaVersion="shopmap.motion.study.1", protocolLF=PIN, releaseState="RESEARCH_ONLY",
                   evidenceStatus="MAP_ONLY", bindingStatus="UNBOUND", sourceMode="real",
                   scaleVerified=False, physicalAccuracy=None, physicalSyncVerified=False, storeId=None,
                   limitations=doc["assessment"]["limitations"], clips={}, prefixes=doc["decode"]["prefixes"])
    for key in ids:
        begin = perf_counter()
        views, middle, inputs = sample(key)
        print(key, "decoded", len(views), "+", len(middle), "midpoints", flush=True)
        load_ms = (perf_counter()-begin)*1000
        report, trace, review = evaluate(views, middle, inputs, doc, cfg)
        report.update(loadMs=load_ms, seconds=perf_counter()-begin)
        if save:
            payloads = {key+"-motion-trace.json": encode_json(dict(source=inputs, methods=trace))}
            if review:
                payloads[key+"-motion.json"] = encode_json(review)
                payloads[key+"-motion.svg"] = svg(review)
                payloads[key+"-motion.gltf"] = encode_json(gltf(review))
            report["artifacts"] = publish(payloads)
        summary["clips"][key] = report
        print(key, "selected", report["selection"], flush=True)
        for method, study in report["scores"].items():
            rows = study["prefixes"]
            s = rows[-1]["check"]["separated"]
            print("  ", method, [r["registeredCameras"] for r in rows],
                  "separated", s["transferred"], "/", s["probes"], "midpoint P50", s["midReprojectionPx"]["p50"],
                  flush=True)
    m = psutil.Process().memory_info()
    summary["runtime"] = dict(python=sys.version.split()[0], opencv=cv2.__version__, numpy=np.__version__,
                              wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                              rss=m.rss, peakRSS=getattr(m, "peak_wset", None), gpu=None,
                              script=digest(Path(__file__).read_bytes().replace(b"\r\n", b"\n")))
    if save:
        print(json.dumps(publish({"motion-results.json": encode_json(summary, pretty=True)})))
    print(summary["runtime"])
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--fetch", choices=sorted(SUFFIX), help="Explicit opt-in. Verify or retrieve one pinned public clip.")
    choice.add_argument("--clip", choices=[c["id"] for c in plan()["clips"] if c["split"] == "diagnostic"],
                        help="Evaluate one diagnostic clip only.")
    parser.add_argument("--no-save", action="store_true", help="Do not publish artifacts.")
    opts = parser.parse_args()
    if opts.fetch:
        if opts.no_save:
            parser.error("--fetch cannot be combined with --no-save")
        print(opts.fetch, fetch(opts.fetch))
        return
    selected = [opts.clip] if opts.clip else [c["id"] for c in plan()["clips"] if c["split"] == "diagnostic"]
    require(selected, "NO_INPUT")
    run(selected, not opts.no_save)


if __name__ == "__main__":
    main()
