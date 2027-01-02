"""Run frozen focus ablations. Diagnostic runs replay the recorded WALK seed, not a new selection."""
from __future__ import annotations

import argparse
import json
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_public_video import PIN as SOURCE, plan, sample
from packages.shopmap.capture import ROOT, protocol, require, digest, inspect_images
from packages.shopmap.motion_check import probes, agreement
from packages.shopmap.multiview import extract
from packages.shopmap.review_export import svg, gltf
from packages.shopmap.sparse_sfm import initialize, finish_map
from packages.shopmap.walk_focus import policy, PIN, refine_focus
from packages.shopmap.walk_resection import resect
from packages.shopmap.walk_tracks import settings, sequence, seed_score
from scripts.spatial_motion import evaluate, scene

PARENT = "af140619af1206f451ec692babbc43278beadcb5c11d28c3bd78895bb3a78586"
REPORTS = ROOT / "reports/tasks/spatial_intelligence_digital_twin_v1"


def reference():
    raw = (REPORTS / "motion_results.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PARENT and policy()["motionLF"] == SOURCE, "FOCUS_PARENT")
    return json.loads(raw)


def prepare(views, middle, base, doc, cfg):
    require(all(v["duplicateOf"] is None for v in inspect_images(views)), "FOCUS_DUPLICATE")
    ft, edges = sequence(views, cfg)
    groups = [[f.xy] for f in ft]
    for method in ("ORB", "AKAZE"):
        for view, group in zip(views, groups, strict=True):
            group.append(extract(view, method, cfg["matching"]["maxFeatures"]).xy)
    checks = probes(views, middle, [np.vstack(g) for g in groups], doc["assessment"])
    require(sum(p.separated.sum() for p in checks) == base["check"]["separated"]["probes"]
            and sum(len(p.separated) for p in checks) == base["check"]["all"]["probes"], "PROBES_CHANGED")
    return ft, edges, checks


def describe(outcome, checks, views, cfg):
    check = agreement(views, checks, outcome, cfg)
    return dict(registered=outcome["registeredCameras"], support=outcome.get("supportPlane", {}).get("status"),
                points=len(outcome["points"]), multiView=outcome.get("multiViewLandmarks"),
                adjustment=outcome["bundleAdjustment"], residualPx=outcome["reprojectionPx"],
                check={k: v for k, v in check.items() if k != "slots"})


def compare(views, features, edges, checks, previous, cfg):
    start = perf_counter()
    walk = dict(settings(), robustPlane=True)
    usable = sorted((e for e in edges if e.relative is not None), key=seed_score, reverse=True)
    names = [[views[e.i].image_id, views[e.j].image_id] for e in usable]
    seeds = previous["seedImages"]
    require((not names and not seeds) or seeds in names[:walk["local"]["maxSeeds"]], "FOCUS_SEED")
    rank = names.index(seeds) if seeds else 0
    report, seed, poses, xyz, index = initialize(views, features, edges, cfg, seed_index=rank, walk=walk)
    require(len(poses) == previous["registeredCameras"] and len(xyz) == previous["pointCount"] and
            report["usableEdges"] == previous["usableEdges"], "FOCUS_GRAPH")
    results = dict(seed=seeds, n=len(views), initialCameras=len(poses),
                   models={}, resection=[], triangulatingCameras=[views[i].image_id for i in poses])
    if not seed:
        results["status"] = "NO_VALID_BASELINE"
        missing = describe(report, checks, views, cfg)
        results["models"] = {mode: missing for mode in ("GAUGE", "FOCAL", "RESECTION")}
        return results, None
    for mode in ("GAUGE", "FOCAL"):
        adjusted, new, points, info = refine_focus(views, features, poses, xyz, index, focal=mode == "FOCAL")
        fit = finish_map(report, seed, adjusted, features, new, points, index, info, walk, start)
        results["models"][mode] = describe(fit, checks, adjusted, cfg)
    extra, attempts = resect(adjusted, features, new, points, index, cfg)
    fitted = finish_map(report, seed, adjusted, features, new, points, index, info, walk, start, extra=extra)
    results["models"]["RESECTION"] = describe(fitted, checks, adjusted, cfg)
    results["models"]["RESECTION"]["residualScope"] = "TRIANGULATION_OBSERVATIONS_PLUS_PNP_TRAIN_INLIERS"
    results.update(resection=attempts, localizedOnly=[views[i].image_id for i in extra],
                   status=fitted["status"], seconds=perf_counter()-start)
    for variant in results["models"].values():
        for k in ("all", "separated"):
            require(variant["check"][k]["probes"] == previous["check"][k]["probes"], "FOCUS_DENOMINATOR")
    return results, fitted


def run(confirmation=False, save=False):
    split = "confirmation" if confirmation else "diagnostic"
    spec = policy()
    doc, cfg = plan(), protocol()
    prior = reference()["clips"]
    cv2.setNumThreads(cfg["selection"]["threads"])
    started, cpu = perf_counter(), process_time()
    report = dict(schemaVersion="shopmap.motion.focus.1", protocolLF=PIN, parentLF=PARENT, split=split,
                  releaseState="RESEARCH_ONLY", evidenceStatus="MAP_ONLY", bindingStatus="UNBOUND", sourceMode="real",
                  scaleVerified=False, physicalAccuracy=None, physicalSyncVerified=False, storeId=None, trials={})
    for key in spec["splits"][split]:
        begin = perf_counter()
        views, middle, inputs = sample(key)
        require(inputs["selection"]["split"] == split, "FOCUS_SPLIT")
        if confirmation:
            base, trace, baseline = evaluate(views, middle, inputs, doc, cfg)
            if save:
                assets = {key+"-motion-trace.json": encode_json(dict(source=inputs, methods=trace))}
                if baseline:
                    assets[key+"-motion.json"] = encode_json(baseline)
                base["artifacts"] = publish(assets)
            report["confirmation"] = base
        else:
            base = prior[key]
            require(base["source"]["scope"] == inputs["scope"], "FOCUS_RASTER")
        prefix = base["scores"]["WALK_ROOTSIFT"]["prefixes"]
        features, edges, checks = prepare(views, middle, prefix[-1], doc, cfg)
        trial = dict(sourceChecksum=inputs["sourceChecksum"], scope=inputs["scope"], prefixes=[], artifacts={})
        for previous in prefix if confirmation else prefix[-1:]:
            n = previous["n"]
            result, fit = compare(views[:n], features[:n], [e for e in edges if e.j < n], checks[:n-2],
                                  previous, cfg["matching"])
            trial["prefixes"].append(result)
            print(key, n, result["status"], previous["check"]["separated"]["transferred"], flush=True)
            for method, m in result["models"].items():
                s = m["check"]["separated"]
                print(" ", method, m["adjustment"]["status"], m["adjustment"].get("selectedFocalPx"),
                      m["registered"], s["transferred"], "/", s["probes"], s["midReprojectionPx"]["p50"], flush=True)
        if fit is not None:
            # This is always the predeclared resection variant, never a choice using check outcomes.
            review = scene(inputs, views, fit)
            trial.update(geometryVersion=review["geometryVersion"], calibrationVersion=review["calibrationVersion"],
                         coordinateFrame=review["coordinateFrame"])
            if save:
                trial["artifacts"] = publish({key+"-refit.json": encode_json(review),
                                              key+"-refit.svg": svg(review), key+"-refit.gltf": encode_json(gltf(review))})
        report["trials"][key] = dict(trial, seconds=perf_counter()-begin)
    m = psutil.Process().memory_info()
    report["runtime"] = dict(cpuSeconds=process_time()-cpu, wallSeconds=perf_counter()-started,
                             peakRSS=getattr(m, "peak_wset", None), rss=m.rss, gpu=None)
    if save:
        print(json.dumps(publish({"motion-"+split+".json": encode_json(report, pretty=True)})))
    print(report["runtime"])
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirmation", action="store_true", help="Run the reserved interval with the fixed protocol.")
    parser.add_argument("--save", action="store_true", help="Publish measured JSON, SVG and glTF under the shared cap.")
    args = parser.parse_args()
    run(args.confirmation, args.save)
