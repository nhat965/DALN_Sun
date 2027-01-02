"""Site03 non-commercial research. Fit at 400, then check fixed-time repeatability."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import ROOT, PROTOCOL, digest, require, stats
from packages.shopmap.display_bundle import fit_display, prior_display
from packages.shopmap.display_study import sensitivity, face_geometry
from packages.shopmap.display_support import image_support, check_support, check_transfer
from packages.shopmap.rig_consensus import REPORTS
from scripts.spatial_screen import setup, PIN as SCREEN

PLAN = PROTOCOL.with_name("spatial-site03-display-v1.json")
PIN = "a07682d06c4bfc4cf270255d63d4c3aaa7694dc7c8b1f6dd44acb64536700512"
PREVIOUS = {
    "raster_audit": ("rectifiedChecksums", "ef5cfd9a7be3ef9cefbd4d4c578fcabe29283dce963c00db18f85006a4e0c8d7"),
    "walk_site03": ("rectifiedGrayDigests", "32286e1e7b2aeb151c67fc8db773dd31a2b9b24ab872702e5c4655e60c4b2aa9"),
}


def verify_split(previous, rasters, views, fit, held):
    """Verify pixel identity as well as the image indices. A renamed frame is not a new probe."""
    expected = {f"{v}_f{frame:04d}_eye0" for v in views for frame in [fit, *held]}
    require(set(rasters) == expected and len(set(rasters.values())) == len(expected), "DISPLAY_RASTERS")
    old = set(previous.values())
    for key, checksum in rasters.items():
        if int(key[4:8]) == fit:
            require(previous.get(key) == checksum, "DISPLAY_TRAIN_RASTER")
        else:
            require(key not in previous and checksum not in old, "DISPLAY_REPEATED_RASTER")


def setup_display():
    raw = PLAN.read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN, "DISPLAY_PROTOCOL")
    plan = json.loads(raw)
    parents = {}
    for name, expected in plan["parents"].items():
        raw = (REPORTS/(name+".json")).read_bytes().replace(b"\r\n", b"\n")
        require(digest(raw) == expected, "DISPLAY_PARENT")
        parents[name] = json.loads(raw)
    screen, cfg, parent, _, scene, masks = setup()
    first, check = parents["reconstruction_results"], parents["shelf_surface"]
    require(first["scope"] == parent["scope"] == check["scope"] == parents["floor_screen"]["scope"] and
            plan["views"] == ["C2", "C4", "C5"] and all(plan[k] == scene[k] for k in
            ("storeId", "datasetId", "sessionId", "evidenceStatus", "releaseState", "bindingStatus")) and
            plan["fit"] in screen["labelScope"]["frames"] and plan["resolution"] == screen["labelScope"]["resolution"]
            and parents["floor_screen"]["protocolLF"] == SCREEN and len(plan["temporalChecks"]) == 2 and
            scene["geometryVersion"] == parent["geometry"]["geometryVersion"], "DISPLAY_SCOPE")
    previous = {}
    for artifact, (field, pin) in PREVIOUS.items():
        raw = (REPORTS/(artifact+".json")).read_bytes().replace(b"\r\n", b"\n")
        require(digest(raw) == pin, "DISPLAY_RASTER_LINEAGE")
        source = json.loads(raw)
        require(source["scope"] == first["scope"], "DISPLAY_REPEATED_SCOPE")
        for key, checksum in source[field].items():
            require(previous.setdefault(key, checksum) == checksum, "DISPLAY_RASTER_MISMATCH")
    seen = {int(key[4:8]) for key in previous}
    require(not set(plan["temporalChecks"]).intersection(seen), "REUSED_IMAGE")
    return plan, first, scene, masks, cfg, check["checks"], previous


def run(workspace, shopmap, save):
    start, cpu = perf_counter(), process_time()
    plan, report, scene, masks, cfg, checks, previous = setup_display()
    cv2.setNumThreads(cfg["selection"]["threads"])
    site = Site03(workspace, shopmap)
    labels = plan["views"]
    views = [plan["segments"][name] for name in labels]
    limits, indices = plan["limits"], [int(n[1:])-1 for n in labels]
    controls = [next(c for c in scene["cameras"] if c["imageId"].startswith(label+"_")) for label in labels]
    fit = []
    pins = {r["imageId"]: r["sourceChecksum"] for r in report["inputQuality"]}
    for i, control in zip(indices, controls, strict=True):
        sample = site._decode(site.doc["cameras"][i], i, False, [plan["fit"]])[0][0]
        require(pins[sample.image_id] == sample.source_hash and sample.camera_id == control["cameraId"]
                and sample.gray.shape[::-1] == tuple(plan["resolution"])
                and sample.scope == report["scope"]["manifestLF"] and
                np.array_equal(sample.k, control["intrinsicMatrix"]), "DISPLAY_TRAIN")
        fit.append(sample)
    k = np.stack([v.k for v in fit])
    trained = perf_counter()
    original = np.stack([v.reference_e for v in fit])
    conditional = np.stack([c["worldToCamera"] for c in controls])
    raw_support = image_support(fit, views, limits)
    samples = [[p if len(p) >= limits["minSamples"] else None for p in vv] for vv in raw_support]
    trials = {
        "publisher": lambda: (prior_display(views, k, original), None),
        "conditional": lambda: (prior_display(views, k, conditional), None),
        "manual": lambda: fit_display(views, k, limits),
        "edges": lambda: fit_display(views, k, limits, samples),
    }
    methods, models = {}, {}
    for name, algorithm in trials.items():
        try:
            model, solver = algorithm()
            if solver:
                solver["normalResidualPx"] = stats(solver["normalResidualPx"])
            models[name] = model
            methods[name] = dict(status="FITTED", fit=solver, temporal={}, centers=model.centers.tolist(),
                                 levels=model.heights.tolist(), dividers=model.columns.tolist())
        except (ValueError, np.linalg.LinAlgError) as exc:
            methods[name] = dict(status="UNAVAILABLE", reason=str(exc))
    end = perf_counter()
    stability, geometry = None, None
    if "manual" in models:
        geometry = face_geometry(models["manual"], views, fit, labels, [masks[k] for k in labels], plan, PIN)
        stability = sensitivity(models["manual"], views, plan)
    score_start = perf_counter()
    inputs = list(fit)
    for name, model in models.items():
        methods[name]["transfer"] = check_transfer(model, checks, plan)
    # The held times cannot change the fitted poses, sampled lines or selected preview.
    held = []
    for i, camera in zip(indices, fit, strict=True):
        images, _ = site._decode(site.doc["cameras"][i], i, False, plan["temporalChecks"])
        require(all(v.camera_id == camera.camera_id and v.scope == camera.scope and
                    np.array_equal(v.k, camera.k) for v in images), "DISPLAY_HELD")
        held.append(images)
        inputs.extend(images)
    verify_split(previous, site.rasters.by_slot, labels, plan["fit"], plan["temporalChecks"])
    for captures in zip(*held, strict=True):
        support = image_support(captures, views, limits)
        for name in ("manual", "edges"):
            if name in models:
                methods[name]["temporal"][str(captures[0].frame)] = check_support(models[name], support, limits)
    require(len(site.rasters.by_slot) == len(inputs) == 9, "DISPLAY_RASTERS")
    result = dict(schemaVersion=plan["schemaVersion"], scope=report["scope"], protocolLF=PIN,
                  evidenceStatus="MAP_ONLY", sourceMode="real", releaseState="RESEARCH_ONLY", bindingStatus="UNBOUND",
                  geometry=geometry, methods=methods, stability=stability, baselineGeometry=scene["geometryVersion"],
                  physicalAccuracy=None, scaleVerified=False, physicalSyncVerified=False, limits=plan["nonClaims"],
                  fit=plan["fit"], frameChecks=plan["temporalChecks"], pxLimit=limits["repeatabilityPx"],
                  samples=[[len(p) for p in row] for row in raw_support], views=labels,
                  rectifiedGrayDigests=site.rasters.by_slot, sourceChecksums={v.image_id: v.source_hash for v in inputs},
                  runtime=dict(opencv=cv2.__version__, wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                               loadSeconds=trained-start, fitSeconds=end-trained, sensitivitySeconds=score_start-end,
                               checksSeconds=perf_counter()-score_start,
                               peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None)))
    if save:
        print(json.dumps(publish({"display-review.json": encode_json(result, pretty=True)})))
    for name, trial in methods.items():
        print(name, trial["status"], trial.get("reason"), {k: (s["within"], s["total"], s["errorPx"]["p50"])
              for k, s in trial.get("transfer", {}).items()}, [s["all"]["within"] for s in trial.get("temporal", {}).values()])
    print("panels", geometry and len(geometry["faces"]), geometry and geometry["floor"]["counts"])
    print(stability, result["runtime"])
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    p.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    p.add_argument("--no-save", action="store_true")
    args = p.parse_args()
    run(args.source, args.shopmap, not args.no_save)
