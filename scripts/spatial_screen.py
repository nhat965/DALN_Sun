"""Test conditional floor evidence on visually reviewed regions, without modifying any source poses."""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import replace
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import PROTOCOL, ROOT, digest, require
from packages.shopmap.conditional_evidence import transfer_depth
from packages.shopmap.floor_screen import FLOOR, FURNITURE, OpticalRays, evaluate, fit_levels, label_image, rates, region_at
from packages.shopmap.rig_consensus import REPORTS
from packages.shopmap.stereo_depth import measure_depth
from scripts.spatial_conditional import study
from scripts.spatial_floor import PARENT, references

PLAN = PROTOCOL.with_name("spatial-site03-floor-screen-v1.json")
PIN = "4820a918010c6c0e67c0a7cf6e5ceac4e7a32c1dcb0f80c401bd3b39b1f8377a"


def setup():
    raw = PLAN.read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN, "SCREEN_PLAN")
    plan = json.loads(raw)
    policy, cfg, _ = study()
    parent, g = references()
    trace = (REPORTS/"floor_evidence.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(trace) == plan["traceLF"], "SCREEN_TRACE")
    evidence = json.loads(trace)
    test, scope = plan["evaluation"], plan["labelScope"]
    require(evidence["parentLF"] == plan["geometryParentLF"] == PARENT and
            evidence["geometryVersion"] == g["geometryVersion"] and evidence["scope"] == parent["scope"] and
            all(plan[k] == g[k] for k in ("storeId", "sessionId", "datasetId", "releaseState", "evidenceStatus"))
            and test["band"] == evidence["floorBand"] == cfg["calibrated"]["floorBand"]
            and test["fitFrame"] in parent["fit"] and set(scope["frames"]) - {test["scoreFrame"]} ==
            set(cfg["selection"]["existingFrames"]) and test["scoreFrame"] not in
            policy["fit"]+policy["otherStudies"]+policy["held"], "SCREEN_LINEAGE")
    masks = {key: label_image(regions, scope["resolution"], scope["insetPx"])
             for key, regions in plan["regions"].items()}
    return plan, cfg, parent, evidence, g, masks


def audit_cells(trace, grid, poses, masks, frames):
    rows = []
    for index, p in enumerate(trace["points"]):
        xy = np.array([p["column"], p["row"]])
        point = np.r_[grid["bounds"][:2]+(xy+.5)*grid["cellSize"], 0., 1.]
        reviews, good, contradict = {}, set(), set()
        for image_id, _, _ in p["evidence"]:
            key, frame = image_id.split("_f")
            require(key in poses and image_id not in reviews, "SCREEN_RAY")
            uvz = poses[key] @ point
            require(uvz[2] > 0, "SCREEN_CHEIRALITY")
            code = region_at(masks[key], (uvz[:2]/uvz[2])[None, :])[0] if int(frame) in frames else 0
            if code == FLOOR:
                good.add(key)
                reviews[image_id] = "FLOOR_REGION"
            elif code == FURNITURE:
                contradict.add(key)
                reviews[image_id] = "FURNITURE_REGION"
            else:
                reviews[image_id] = "UNREVIEWED"
        status = ("FURNITURE_VETO" if contradict else "DUAL_FLOOR_REGION" if len(good) >= 2 else "INCONCLUSIVE")
        rows.append(dict(index=index, status=status, reviews=reviews))
    both = [r for r, p in zip(rows, trace["points"], strict=True) if min(p["repeatedViews"], p["stableViews"]) >= 2]
    counts = lambda entries: dict(Counter(r["status"] for r in entries))
    return dict(total=len(rows), all=counts(rows), repeatedAndStable=counts(both), cells=rows)


def run(workspace, shopmap, save):
    begin, cpu = perf_counter(), process_time()
    plan, cfg, parent, evidence, g, masks = setup()
    cv2.setNumThreads(cfg["selection"]["threads"])
    site = Site03(workspace, shopmap)
    sel = plan["evaluation"]
    records, matrices, pins = {}, {}, {}
    for c, pin in zip(g["cameras"], sel["scoreFrameDecodedBGR"], strict=True):
        cid = c["cameraId"]
        index = list(site.sources).index(cid)
        key = site.sources[cid]["id"]
        require(key in masks and key not in matrices, "SCREEN_CAMERAS")
        views, rig = site._decode(site.doc["cameras"][index], index, True, [sel["fitFrame"], sel["scoreFrame"]])
        fit, held = views
        e = np.array(c["worldToCamera"])
        require(held.source_hash == pin and
                fit.source_hash == parent["sourceChecksums"][fit.image_id] and
                np.array_equal(c["intrinsicMatrix"], fit.k) and masks[key].shape == held.mask.shape,
                "SCREEN_IMAGE")
        matrices[key] = fit.k @ e
        pins.update({v.image_id: v.source_hash for v in views})
        train, score = measure_depth(rig, cfg["calibrated"])
        params = fit_levels(transfer_depth(fit, train, e), masks[key], sel)
        rays = OpticalRays(replace(held, reference_e=e), transfer_depth(held, score, e))
        records[key] = (cid, params, rays)
    require(set(matrices) == set(masks) and len(site.rasters.by_slot) == 2*len(pins), "SCREEN_SENSOR_LIST")
    offsets = [p["medianZ"] for _, p, _ in records.values() if p["medianZ"] is not None]
    level = float(np.median(offsets)) if len(offsets) >= 3 else None
    cameras = {}
    for key, (cid, params, rays) in records.items():
        cameras[key] = dict(cameraId=cid, fit=params, **evaluate(rays, masks[key], sel, level, params))
    totals = {k: rates([row["methods"][k] for row in cameras.values()])
              for k in ("nominal", "context", "shared", "local", "tilted")}
    review = audit_cells(evidence, g["floorEvidence"], matrices, masks, plan["labelScope"]["frames"])
    result = dict(schemaVersion=plan["schemaVersion"], scope=parent["scope"], geometryVersion=g["geometryVersion"],
                  calibrationVersion=g["calibrationVersion"], coordinateFrame=g["coordinateFrame"],
                  evidenceStatus="MAP_ONLY", releaseState="RESEARCH_ONLY", bindingStatus="UNBOUND",
                  physicalAccuracy=None, scaleVerified=False, protocolLF=PIN, parentLF=plan["traceLF"],
                  fitFrame=sel["fitFrame"], scoreFrame=sel["scoreFrame"], stereoPairs=len(pins),
                  sourceChecksums=pins, rectifiedGrayDigests=site.rasters.by_slot,
                  sourceMode="real", reviewedFrames=plan["labelScope"]["frames"],
                  sharedZ=level, cameras=cameras, totals=totals, review=review, limitations=sel["limits"],
                  runtime=dict(wallSeconds=perf_counter()-begin, cpuSeconds=process_time()-cpu, opencv=cv2.__version__,
                               peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None)))
    print(level, review["all"], review["repeatedAndStable"])
    for name, row in totals.items():
        print(name, row)
    print(result["runtime"])
    if save:
        print(json.dumps(publish({"floor-screen.json": encode_json(result)})))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    run(args.source, args.shopmap, not args.no_save)
