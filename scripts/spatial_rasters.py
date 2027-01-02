"""Re-decode the original Site03 exposure audit through the common pixel domain."""
import argparse
import json
import os
from pathlib import Path
import re

import cv2
import numpy as np

from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import ROOT, digest, protocol, require
from packages.shopmap.coverage import lattice
from packages.shopmap.rig_consensus import REPORTS
from packages.shopmap.stereo_depth import measure_depth
from scripts.spatial_floor import references, frame_support

PIN = "ef5cfd9a7be3ef9cefbd4d4c578fcabe29283dce963c00db18f85006a4e0c8d7"


def run(workspace, shopmap):
    raw = (REPORTS/"raster_audit.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN, "RASTER_AUDIT_PIN")
    manifest = json.loads(raw)
    source = (REPORTS/"floor_evidence.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(source) == manifest["traceLF"], "RASTER_TRACE_PIN")
    trace = json.loads(source)
    parent, scene = references()
    cfg = protocol()
    cv2.setNumThreads(cfg["selection"]["threads"])
    site = Site03(workspace, shopmap)
    require(parent["scope"] == manifest["scope"] == cfg["scope"] and site.metrics["videos"] ==
            manifest["sourceVideos"] and trace["geometryVersion"] == scene["geometryVersion"], "RASTER_SOURCE")
    expected = manifest["rectifiedChecksums"]
    grid = scene["floorEvidence"]
    full, shape = lattice(grid["bounds"], grid["cellSize"])
    xyz = full[[p["row"]*shape[1]+p["column"] for p in trace["points"]]]
    checked = 0
    for i, spec in enumerate(site.doc["cameras"]):
        epochs = [set(), set()]
        for slot in expected:
            match = re.fullmatch(f"C{i+1}_f([0-9]{{4}})_eye([01])", slot)
            if match:
                frame, eye = map(int, match.groups())
                epochs[eye].add(frame)
        require(set(parent["fit"]) <= epochs[1] <= epochs[0], "RASTER_STEREO_SPLIT")
        times = parent["fit"]+sorted(epochs[1]-set(parent["fit"]))
        views, rig = site._decode(spec, i, True, times)
        if epochs[0] != epochs[1]:
            site._decode(spec, i, False, sorted(epochs[0]-epochs[1]))
        if not i:
            continue  # Isolated camera has no conditional pose or grid support.
        camera = scene["cameras"][i-1]
        require(camera["cameraId"] == spec["id"], "RASTER_CAMERA")
        for view, depth in zip(views[:len(parent["fit"])], measure_depth(rig, cfg["calibrated"])):
            mask, stable, delta = frame_support(view, depth, camera["worldToCamera"], xyz, trace["floorBand"])
            recorded = {j: (d, b) for j, p in enumerate(trace["points"]) for k, d, b in p["evidence"]
                        if k == view.image_id}
            actual = {j: (round(float(delta[j]), 6), bool(stable[j])) for j in np.flatnonzero(mask)}
            require(actual == recorded, "RASTER_SUPPORT_CHANGED")
            checked += len(actual)
    require(site.rasters.by_slot == expected and len(site.rasters.by_raster) == manifest["distinct"] and
            checked == manifest["matchedEvidence"] and len(xyz) == manifest["matchedCells"], "RASTER_AUDIT")
    print(len(expected), "unique rectified eye frames,", checked, "depth records on", len(xyz), "cells")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    args = parser.parse_args()
    run(args.source, args.shopmap)
