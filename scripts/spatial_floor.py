"""Trace each training cell of a frozen conditional Site03 solution to individual stereo frames."""
from __future__ import annotations

import argparse
from dataclasses import replace
import json
import os
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from packages.dataset_manifest.spatial_outputs import encode_json, output_root, publish
from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import ROOT, digest, require
from packages.shopmap.coverage import depth_at_floor, lattice
from packages.shopmap.rig_consensus import REPORTS
from packages.shopmap.stereo_depth import measure_depth
from scripts.spatial_conditional import study

PARENT = "266704d6660e8eb4aa4d88df33305ed4f80b7dcde7c15ec6a2be983693b36606"


def references():
    parent = (REPORTS/"conditional_pose.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(parent) == PARENT, "FLOOR_PARENT")
    plan = json.loads(parent)
    name = "conditional-review.json"
    spec = plan["artifacts"][name]
    path = output_root()/(spec["sha256"]+"-"+name)
    require(path.is_file() and not path.is_symlink() and path.stat().st_size == spec["bytes"] <= 524288,
            "FLOOR_GEOMETRY")
    raw = path.read_bytes()
    require(digest(raw) == spec["sha256"], "FLOOR_GEOMETRY")
    scene = json.loads(raw)
    require(plan["optimization"][plan["selected"]]["eligible"] and scene["model"] == plan["selected"]
            and scene["geometryVersion"] == plan["geometry"]["geometryVersion"] and
            scene["evidenceStatus"] == "MAP_ONLY" and scene["scaleVerified"] is False and
            scene["bindingStatus"] == "UNBOUND", "FLOOR_AUTHORITY")
    return plan, scene


def frame_support(view, depth, pose, xyz, band):
    from packages.shopmap.conditional_evidence import transfer_depth
    e = np.asarray(pose, dtype=float)
    reposed = replace(view, reference_e=e)
    transformed = transfer_depth(view, depth, e)
    result = depth_at_floor(reposed, transformed, xyz, band)
    # Sensitivity analysis only. Rays are perturbed without altering depth or winning a vote.
    positive = depth_at_floor(reposed, transformed, xyz, band, yaw_deg=1.)
    negative = depth_at_floor(reposed, transformed, xyz, band, yaw_deg=-1.)
    stable = result["floor"] & positive["floor"] & negative["floor"]
    return result["floor"], stable, result["delta"]


def execute(source, shopmap):
    start = perf_counter()
    plan, cfg, _ = study()
    parent, scene = references()
    cv2.setNumThreads(cfg["selection"]["threads"])
    site = Site03(source, shopmap)
    grid = scene["floorEvidence"]
    full, shape = lattice(grid["bounds"], grid["cellSize"])
    cells = [(x, y) for y, a, b in grid["floor"] for x in range(a, b)]
    require(list(shape) == grid["shape"] and len(set(cells)) == len(cells) ==
            parent["grids"][scene["model"]]["fit"]["multiViewFloorCells"], "FLOOR_DENOMINATOR")
    xyz = full[[y*shape[1]+x for x, y in cells]]
    supports = [[] for _ in cells]
    for camera in scene["cameras"]:
        cid = camera["cameraId"]
        index = list(site.sources).index(cid)
        views, rig = site._decode(site.doc["cameras"][index], index, True, plan["fit"])
        require(len(views) == len(parent["fit"]) and all(v.source_hash == parent["sourceChecksums"][v.image_id]
                for v in views), "FLOOR_INPUT")
        for v, d in zip(views, measure_depth(rig, cfg["calibrated"]), strict=True):
            mask, stable, delta = frame_support(v, d, camera["worldToCamera"], xyz, cfg["calibrated"]["floorBand"])
            for i in np.flatnonzero(mask):
                supports[i].append([v.image_id, round(float(delta[i]), 6), bool(stable[i])])
    rows = []
    for (x, y), evidence in zip(cells, supports, strict=True):
        sensors = {name.split("_")[0] for name, _, _ in evidence}
        expected = [src["cameraId"] for src in grid["cameras"]
                    if any(t == y and a <= x < b for t, a, b in src["floor"])]
        require(len(sensors) >= 2 and {site.sources[key]["id"] for key in expected} == sensors, "FLOOR_SUPPORT")
        repeated = sum(sum(name.startswith(cam+"_") for name, _, _ in evidence) >= 2 for cam in sensors)
        robust = {name.split("_")[0] for name, _, good in evidence if good}
        rows.append(dict(column=x, row=y, evidence=evidence, repeatedViews=repeated, stableViews=len(robust)))
    result = dict(schemaVersion="shopmap.floor.evidence.1", evidenceStatus="MAP_ONLY", bindingStatus="UNBOUND",
                  geometryVersion=scene["geometryVersion"], calibrationVersion=scene["calibrationVersion"],
                  coordinateFrame=scene["coordinateFrame"], parentLF=PARENT, sourceMode="reconstructed",
                  releaseState="RESEARCH_ONLY", scaleVerified=False, physicalAccuracy=None, frames=plan["fit"],
                  scope=parent["scope"], stereoPairs=len(scene["cameras"])*len(plan["fit"]),
                  method="Fixed training cells only. One near-Z vote per camera and frame. Repeated requires two times "
                  "per sensor. Stable requires the same near-Z test under both +1 and -1 degree yaw at that frame.",
                  floorBand=cfg["calibrated"]["floorBand"], yawSensitivityDeg=1, points=rows,
                  repeated=sum(r["repeatedViews"] >= 2 for r in rows), stable=sum(r["stableViews"] >= 2 for r in rows),
                  wallSeconds=perf_counter()-start)
    print(len(rows), "multi-view cells,", result["repeated"], "repeated,", result["stable"], "stable")
    print(json.dumps(publish({"floor-evidence.json": encode_json(result)})))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    args = parser.parse_args()
    execute(args.source, args.shopmap)
