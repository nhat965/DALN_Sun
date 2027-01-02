"""Reproduce the R12 image walk or the separate real Site03 transfer diagnostic."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.shopmap.capture import ROOT, digest, protocol, require
from packages.shopmap.experiment import method_analysis
from packages.shopmap.synthetic_walk import layout, render_walk, walk_inputs
from packages.shopmap.walk_metrics import synthetic_record, synthetic_metrics
from packages.shopmap.walk_tracks import PIN, settings


def analysis(views, cfg, plan, sizes, controls=None):
    _, traces, _ = method_analysis(views, cfg, sizes, controls=controls, walk=plan)
    return {k: v["solutions"] for k, v in traces.items()}


def benchmark(cfg, plan, *, runner=analysis):
    bench = plan["benchmark"]
    g = layout(bench["registry"])
    sizes = bench["prefixes"]
    domains = {}
    for repeat, texture in [(False, "varied"), (True, "tiled")]:
        rasters, poses, collection = render_walk(g, repeat, PIN)
        trials = {}
        for supplied, name in [(False, "estimated"), (True, "supplied")]:
            views = walk_inputs(rasters, collection, supplied)
            solved = runner(views, cfg, plan, sizes)
            require(list(solved) == cfg["matching"]["methods"]+[plan["local"]["method"]], "WALK_METHODS")
            observations = synthetic_record(collection, views, poses, solved, sizes)
            trials[name] = observations
            print(texture, name, {k: [r["registeredCameras"] for r in rows]
                                  for k, rows in observations["methods"].items()}, flush=True)
        domains[texture] = trials
    return dict(sourceMode="synthetic", evidenceStatus="SIMULATION_ONLY", datasetId=g["datasetId"],
                storeId=g["storeId"], geometryVersion=g["version"], registryLF=g["pin"],
                renderedImages=2*max(sizes), prefixes=sizes, score=bench["score"], results=domains)


def real(cfg, plan, source, shopmap):
    from packages.dataset_manifest.spatial_site import Site03
    from packages.dataset_manifest.spatial_stills import load_stills, single_time
    from packages.shopmap.rig_consensus import REPORTS
    from packages.shopmap.rig_evaluation import evaluation_pairs
    from scripts.spatial_images import additional, evaluate, exclusion
    from scripts.spatial_rasters import PIN as audit_pin
    spec = plan["real"]
    site = Site03(source, shopmap)
    first, raw = single_time(site)
    audit = (REPORTS/"raster_audit.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(audit) == audit_pin, "WALK_PREVIOUS_INPUTS")
    prior = json.loads(audit)
    known = prior["rectifiedChecksums"]
    times = spec["diagnostic"]
    require(all(site.doc[k] == spec[name] for k, name in (("dataset_id", "datasetId"), ("session_id", "sessionId"),
                ("site_id", "storeId"))) and prior["scope"] == cfg["scope"] and
            all(known[k] == v for k, v in site.rasters.by_slot.items()) and
            all(v.frame in spec["training"] for v in first), "WALK_SITE_SCOPE")
    by_mode, all_inputs = {}, []
    for supplied, name in [(False, "estimated"), (True, "supplied")]:
        views, _ = load_stills(first, raw, supplied)
        controls = {}
        trials = analysis(views, cfg, plan, [len(views)], controls)
        by_mode[name] = views, trials
        all_inputs.extend(controls.values())
    excluded = exclusion(all_inputs, len(first))
    old = sorted({int(k.split("_")[1][1:]) for k in known})
    held = additional(site, dict(additionalEvaluation=times, exclude=old, fit=spec["training"]))
    new = {key: pin for key, pin in site.rasters.by_slot.items() if key not in known}
    require(len(new) == len(held) and not set(new.values()).intersection(known.values()), "WALK_HELD_REPEAT")
    checks = evaluation_pairs(first, held, cfg["matching"])
    results = {}
    for mode, (views, trials) in by_mode.items():
        by_method = {}
        for method, (fit,) in trials.items():
            evaluation = evaluate(views, first, excluded, checks, fit, cfg["matching"], all_slots=True)
            record = {k: fit[k] for k in ("registeredCameras", "registeredImages", "pointCount",
                       "multiViewLandmarks", "reprojectionPx", "bundleAdjustment", "summedStageMs",
                       "initializations", "unregisteredCameras") if k in fit}
            plane = fit.get("supportPlane")
            if plane:
                record["supportPlane"] = dict(status=plane["status"], reason=plane["reason"], usableAsFloor=False)
            pairs = [dict(ids=r["ids"], accepted=r["candidate"]["separated"]["accepted"],
                          matches=r["candidate"]["separated"]["symmetricEpipolarPx"]["n"])
                     for r in evaluation["pairs"] if r["candidate"]]
            by_method[method] = dict(fit=record, agreement=evaluation["agreement"], supportedPairs=pairs,
                                     allPairSlots=len(evaluation["pairs"]))
        results[mode] = by_method
        print(mode, {k: v["agreement"]["separated"] for k, v in by_method.items()}, flush=True)
    return dict(sourceMode="real", evidenceStatus="MAP_ONLY", scope=cfg["scope"], priorAuditLF=audit_pin,
                training=spec["training"], primaryInputs=len(first), checks=len(held), evaluation=times,
                sourceChecksums={v.image_id: v.source_hash for v in first+held},
                rectifiedGrayDigests=site.rasters.by_slot, results=results, limits=spec["note"])


def plane_check(cfg, plan):
    """Post hoc paired robustness analysis. The image solver runs once per prefix."""
    cfg["matching"]["methods"] = []

    def compare(views, config, policy, sizes):
        bank = analysis(views, config, dict(policy, comparePlanes=True), sizes)
        return bank

    g = layout(plan["benchmark"]["registry"])
    sizes = plan["benchmark"]["prefixes"]
    data = []
    for repeat in (False, True):
        rasters, poses, collection = render_walk(g, repeat, PIN)
        for supplied in (False, True):
            views = walk_inputs(rasters, collection, supplied)
            fits = compare(views, cfg, plan, sizes)[plan["local"]["method"]]
            for n, fit in zip(sizes, fits, strict=True):
                paired = {}
                for method in ("supportPlane", "robustPlane"):
                    row = dict(fit, supportPlane=fit[method])
                    paired[method] = synthetic_metrics(views[:n], poses[:n], row)["plane"]
                data.append(dict(tiled=repeat, supplied=supplied, prefix=n, registered=fit["registeredCameras"],
                                 calibrationVersion=fit.get("calibrationVersion"), collection=collection, **paired))
            print("Tiled", repeat, "K supplied", supplied, "paired", len(data), flush=True)
    return dict(sourceMode="synthetic", evidenceStatus="SIMULATION_ONLY", datasetId=g["datasetId"],
                storeId=g["storeId"], geometryVersion=g["version"], manifestChecksum=g["pin"],
                comparison="POST_HOC_SAME_SPARSE_POINTS", change="Four TLS rounds vs eight Tukey TLS rounds. "
                "No new exposures, no change to registration, thresholds or survey status.", pairs=data)


def report(data, plan, runtime):
    return dict(schemaVersion=plan["schemaVersion"], protocolLF=PIN, releaseState="RESEARCH_ONLY",
                bindingStatus="UNBOUND", scaleVerified=False, physicalAccuracy=None, limitations=plan["limits"],
                runtime=runtime, **data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--site03", action="store_true", help="Run the separate fixed-camera transfer test.")
    mode.add_argument("--plane-check", action="store_true", help="Compare plane refinement on identical sparse points.")
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    start, cpu = perf_counter(), process_time()
    cfg, plan = protocol(), settings()
    cv2.setNumThreads(cfg["selection"]["threads"])
    if args.site03:
        payload, name = real(cfg, plan, args.source, args.shopmap), "walk-site03.json"
    elif args.plane_check:
        payload, name = plane_check(cfg, plan), "walk-planes.json"
    else:
        payload, name = benchmark(cfg, plan), "walk-synthetic.json"
    runtime = dict(opencv=cv2.__version__, wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                   peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None))
    result = report(payload, plan, runtime)
    print(runtime)
    if not args.no_save:
        print(json.dumps(publish({name: encode_json(result, pretty=True)})))
