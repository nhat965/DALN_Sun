"""Run the separately authorized Retail 0 optical consistency diagnostic. Output is aggregate only."""
from __future__ import annotations

import argparse
from dataclasses import replace
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import psutil

from packages.dataset_manifest.spatial_retail0 import Retail0, PLAN_PIN
from packages.shopmap.affine_sfm import settings
from packages.shopmap.capture import ROOT, protocol, require
from packages.shopmap.experiment import method_analysis
from packages.shopmap.projection_support import projection_window, repeat_support
from packages.shopmap.rig_evaluation import evaluation_pairs
from scripts.spatial_images import exclusion, evaluate


def pair_totals(by_method):
    """Publish only aggregate comparisons, including slots outside the solved graph."""
    table = []
    for index, group in enumerate(zip(*by_method.values(), strict=True)):
        first = group[0]
        require(all(row["ids"] == first["ids"] and row["reference"] == first["reference"]
                    for row in group), "UNPAIRED_ASSESSMENT")
        slot = dict(slot=index+1)
        for subset in ("all", "separated"):
            reference = first["reference"][subset]
            slot[subset] = dict(matches=reference["symmetricEpipolarPx"]["n"], reference=reference["accepted"],
                                **{method: row["candidate"][subset]["accepted"] if row["candidate"] else None
                                   for method, row in zip(by_method, group, strict=True)})
        table.append(slot)
    common = [row for row in table if all(row["all"][name] is not None for name in by_method)]
    totals = {s: {key: sum(row[s][key] for row in common) if common else None
                  for key in ("matches", "reference", *by_method)} for s in ("all", "separated")}
    return dict(slots=table, commonSlots=[row["slot"] for row in common], common=totals)


def run(workspace, data):
    start, cpu = perf_counter(), process_time()
    cfg = protocol()
    cv2.setNumThreads(cfg["selection"]["threads"])
    site = Retail0(workspace, data)
    plan = site.plan
    verified = perf_counter()
    train = site.read(plan["training"])
    first = [v for v in train if v.frame == plan["training"][0]]
    require(len(train) == 24 and len(first) == 6, "RETAIL0_INPUTS")
    # The local reconstruction sees only primary images, K and tags. Never use published poses for initialization.
    free = [replace(v, reference_e=None) for v in first]
    require(all(v.reference_e is None for v in free), "PRIOR_POSE")
    controls = {}
    loaded = perf_counter()
    _, traces, _ = method_analysis(free, cfg, [len(free)], affine=settings(), controls=controls)
    masks = exclusion(controls.values(), len(first))
    fit_done = perf_counter()
    repeat = repeat_support(train, cfg["matching"], plan["photo"]["blockPx"])
    projection = projection_window(first, site.space, plan["projection"]["yawDegrees"])
    check_start = perf_counter()
    held = site.read(plan["evaluation"])
    matches = evaluation_pairs(first, held, cfg["matching"])
    results, comparisons = {}, {}
    for method, trace in traces.items():
        fit = trace["solutions"][0]
        assessment = evaluate(free, first, masks, matches, fit, cfg["matching"], all_slots=True)
        comparisons[method] = assessment["pairs"]
        stats = assessment["agreement"]
        results[method] = dict(registered=fit["registeredCameras"], edges=fit["usableEdges"],
                               landmarks=fit["pointCount"], multiView=fit.get("multiViewLandmarks", 0),
                               reprojectionPx=fit["reprojectionPx"], agreement=stats, status=fit["status"],
                               supportedPairStats=[dict(slot=i+1, **p["candidate"]) for i, p in
                                                   enumerate(assessment["pairs"]) if p["candidate"]],
                               bundle=fit["bundleAdjustment"]["status"], summedStageMs=fit["summedStageMs"])
    mem = psutil.Process().memory_info()
    return dict(schemaVersion=plan["schemaVersion"], sourceMode="real", datasetId=plan["datasetId"],
                sessionId=plan["sessionId"], sourceManifest=site.scope, protocolLF=PLAN_PIN,
                releaseState="RESEARCH_ONLY", binding="UNBOUND", evidenceStatus="MAP_ONLY",
                physicalAccuracy=None, physicalSyncVerified=False, scaleVerified=False, frames=site.frames,
                primaryImages=len(train)+len(held), distinctViews=len(first), imagesForFreeSfM=len(first),
                scoringImages=len(held), rawMediaExported=0, groundTruthRead=False, limitations=plan["limits"],
                referenceProjection=projection, repeatedEvidence=repeat, reconstruction=results,
                comparison=pair_totals(comparisons), lens="PUBLISHER_DISTORTION_UNKNOWN",
                runtime=dict(wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                             verificationSeconds=verified-start, trainingReadSeconds=loaded-verified,
                             fitSeconds=fit_done-loaded, projectionSeconds=check_start-fit_done,
                             evaluationSeconds=perf_counter()-check_start, opencv=cv2.__version__,
                             threads=cv2.getNumThreads(), peakRSS=getattr(mem, "peak_wset", None)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--data", type=Path, required=True, help="Owner-authorized local research source.")
    args = parser.parse_args()
    print(json.dumps(run(args.workspace, args.data), indent=2, allow_nan=False, sort_keys=True))
