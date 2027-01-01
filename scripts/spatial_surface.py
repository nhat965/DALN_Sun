"""Reproduce the unrefined affine tree and measure transfer on a manually delimited shelf view."""
from __future__ import annotations

import argparse
from itertools import chain
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import ROOT, PROTOCOL, digest, protocol, require, stats
from packages.shopmap.rig_consensus import REPORTS, STUDY, supported_points
from packages.shopmap.rig_evaluation import evaluation_pairs
from packages.shopmap.rig_pose import stereo_support, forest
from packages.shopmap.rig_refinement import training_matches
from packages.shopmap.review_export import revision, svg, gltf, build_review
from packages.shopmap.shelf_plane import compare, fit_surface, region_geometry, roi_mask, separated, transfer
from packages.shopmap.sparse_sfm import camera_record
from packages.shopmap.stereo_depth import measure_depth
from scripts.spatial_refine import fit_edges

SURFACE = PROTOCOL.with_name("spatial-site03-shelf-v1.json")


def parent_study(plan, scope):
    path = REPORTS/"rig_consensus.json"
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == plan["consensusLF"], "CONSENSUS_PIN")
    record = json.loads(raw)
    require(record["scope"] == scope and all(plan[k] == scope[k] for k in ("siteId", "datasetId", "sessionId", "license"))
            and not record["scaleVerified"] and record["evidenceStatus"] == "MAP_ONLY", "SURFACE_SCOPE")
    require(not set(plan["protocol"]["evaluationFrames"]).intersection(chain(
        record["fitFrames"], record["additional"], *record["recheck"].values())), "SURFACE_SPLIT")
    affine = record["registration"][0]
    require(affine["method"] == "affine" and affine["total"] == 6, "AFFINE_PARENT")
    return affine["components"][0]


def training(site, plan, parent, cfg):
    poses_ref = parent_study(plan, parent["scope"])
    train, rigs = site.load(stereo=True)
    first = [v for v in train if v.frame == plan["frame"]]
    require(len(first) == 6 and len(train) == 24, "TRAIN_DENOMINATOR")
    depths = [stereo_support([v for v in train if v.camera_id == r.camera_id],
                             measure_depth(r, parent["calibrated"]), cfg) for r in rigs]
    raw = training_matches(first, None, cfg)
    _, edges = fit_edges(first, raw, depths, cfg, parent["matching"])
    poses, tree, loops = forest(len(first), edges)[0]
    require([first[k].camera_id for k in poses] == poses_ref["cameraIds"] and
            [[first[a].camera_id, first[b].camera_id] for a, b in tree] == poses_ref["tree"] and
            all(np.allclose(p, c["worldToCamera"], atol=1e-6, rtol=0)
                for p, c in zip(poses.values(), poses_ref["cameraPoses"], strict=True)), "AFFINE_REPRODUCTION")
    checks, points, residuals = supported_points(first, poses, edges, depths, cfg, tree)
    cameras = [camera_record(first[k], p, residuals[k], poses_ref["coordinateFrame"],
                             poses_ref["calibrationVersion"], "LOCAL_STEREO_CANDIDATE") for k, p in poses.items()]
    return first, raw, poses, cameras, points, checks


def test_matches(site, first, pair, frames, parent, roi, raw):
    held = []
    for i in pair:
        views, _ = site._decode(site.doc["cameras"][i], i, False, frames)
        require([v.frame for v in views] == frames, "EVALUATION_DENOMINATOR")
        held.extend(views)
    require(len({digest(v.gray.tobytes()) for v in held}) == len(held), "REPEATED_TEST_RASTER")
    matches = evaluation_pairs([first[i] for i in pair], held, parent)[0, 1]
    incident = []
    for i in pair:
        incident.append(np.vstack([xy[:, :2] if i == a else xy[:, 2:] for (a, b), xy in raw.items() if i in (a, b)]))
    from scipy.spatial import cKDTree
    trees = [cKDTree(p) for p in incident]
    subsets = []
    for t, x, y in matches:
        inside = roi_mask(x, roi)
        independent = (trees[0].query(x)[0] > 4.) & (trees[1].query(y)[0] > 4.)
        xy = np.c_[x, y]
        subsets.append((t, len(xy), xy[inside], xy[inside & independent]))
    return subsets, {v.image_id: v.source_hash for v in held}


def evaluate(models, marks, samples, settings):
    checks = []
    for key, name, source, target in marks:
        predictions = {}
        for kind, h in models.items():
            pixel = transfer(h, np.array([source], float))[0]
            predictions[kind] = dict(targetPx=pixel.tolist(), errorPx=float(np.linalg.norm(pixel-target)))
        checks.append(dict(id=key, label=name, sourcePx=source, targetPx=target, projected=predictions))
    limit = settings["fitTolerancePx"]
    metrics = {}
    for kind, h in models.items():
        metrics[kind] = dict(
            manualPx=stats([m["projected"][kind]["errorPx"] for m in checks]),
            structuralPx=stats([m["projected"][kind]["errorPx"] for m in checks if m["id"].startswith("J")]),
            objectDetailPx=stats([m["projected"][kind]["errorPx"] for m in checks if m["id"].startswith("D")]),
            all=compare(h, np.vstack([s[2] for s in samples]), limit),
            separated=compare(h, np.vstack([s[3] for s in samples]), limit),
            byFrame=[dict(frame=t, allMatches=n, roi=compare(h, xy, limit), separated=compare(h, sep, limit))
                     for t, n, xy, sep in samples])
    return checks, metrics


def run(site):
    start, cpu = perf_counter(), process_time()
    parent = protocol()
    cfg = json.loads(STUDY.read_bytes())["selection"]
    plan = json.loads(SURFACE.read_bytes())
    spec = plan["protocol"]
    cv2.setNumThreads(cfg["threads"])
    cv2.setRNGSeed(cfg["seed"])
    first, raw, poses, cameras, points, stereo = training(site, plan, parent, cfg)
    training_time = perf_counter()-start
    i, j = [next(k for k, c in enumerate(first) if c.camera_id == plan[role+"Camera"]) for role in ("fit", "check")]
    a, b = first[i], first[j]
    require(all(v.source_hash == plan[role+"ImagePin"] and v.image_id == plan[role+"Image"] and
                list(v.gray.shape[::-1]) == plan["resolution"] for v, role in ((a, "fit"), (b, "check"))), "VIEW_PIN")
    all_xy = raw[i, j]
    subset = all_xy[roi_mask(all_xy[:, :2], plan["roi"])]
    exclude = np.array([x+y for _, _, x, y in plan["marks"]], float)
    xy = subset[separated(subset, exclude)]
    models, q, support = fit_surface(a, b, poses[i], poses[j], xy, spec, parent["matching"])
    areas = region_geometry(a, b, poses[i], poses[j], models, q, plan["regions"])
    fit_time = perf_counter()-start-training_time
    samples, images = test_matches(site, first, (i, j), spec["evaluationFrames"], parent["matching"], plan["roi"], raw)
    checks, metrics = evaluate(models, plan["marks"], samples, spec)
    scope = parent["scope"]
    refs = [scope["manifestLF"], plan["consensusLF"], digest(SURFACE.read_bytes().replace(b"\r\n", b"\n")),
            *site.metrics["videos"].values(), *site.metrics["calibrationPins"].values()]
    review = build_review(dict(datasetId=scope["datasetId"], storeId=scope["siteId"], sessionId=scope["sessionId"]), None,
                          dict(displayed=len(points), samples=points, columns=["x", "y", "z"]), cameras, refs,
                          cameras[0]["coordinateFrame"], "ASSUMED_SCALE", cameras[0]["calibrationVersion"])
    review.pop("geometryVersion")
    review.update(scaleSource="STEREO_DEPTH", axes="anchor optical +X right +Y down +Z forward",
                  surface=dict(sourceCamera=a.camera_id, targetCamera=b.camera_id, regions=areas,
                               annotationOrigin=plan["annotationOrigin"], componentGeometry="RECONSTRUCTED_GEOMETRY"))
    review["geometryVersion"] = revision(review)
    artifacts = {"affine-review.json": encode_json(review), "affine.svg": svg(review), "affine.gltf": encode_json(gltf(review))}
    files = [Path(__file__).resolve(), PROTOCOL, STUDY, SURFACE, ROOT/"scripts/spatial_refine.py",
             ROOT/"packages/dataset_manifest/spatial_site.py",
             *[ROOT/("packages/shopmap/"+k+".py") for k in ("capture", "multiview", "rig_matching", "rig_pose",
                "rig_evaluation", "rig_consensus", "rig_refinement", "shelf_plane", "sparse_sfm", "stereo_depth", "review_export")]]
    report = dict(schemaVersion=plan["schemaVersion"], scope=scope, binding="UNBOUND", sourceMode="reconstructed",
                  evidenceStatus="MAP_ONLY", releaseState="RESEARCH_ONLY", parent=plan["consensusLF"],
                  scaleVerified=False, physicalAccuracy=None, calibrationVersion=review["calibrationVersion"],
                  coordinateFrame=review["coordinateFrame"], geometryVersion=review["geometryVersion"],
                  code={p.relative_to(ROOT).as_posix(): digest(p.read_bytes().replace(b"\r\n", b"\n")) for p in files},
                  protocol=spec, cameras=[c["cameraId"] for c in cameras], cameraInputs=len(first), points=len(points),
                  stereo=stereo, trainingImages={v.image_id: v.source_hash for v in [a, b]}, evaluationImages=images,
                  matches=len(all_xy), inRegion=len(subset), excludedNearManual=len(subset)-len(xy), support=support,
                  transforms={name: h.tolist() for name, h in models.items()}, checks=checks, metrics=metrics,
                  artifacts={k: dict(sha256=digest(b), bytes=len(b)) for k, b in artifacts.items()},
                  runtime=dict(wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                               peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None),
                               reproduceSeconds=training_time, surfaceSeconds=fit_time))
    return report, artifacts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    result, exports = run(Site03(args.source, args.shopmap))
    print(result["support"], result["runtime"])
    for name, row in result["metrics"].items():
        print(name, row["manualPx"], row["all"], row["separated"])
    if not args.no_save:
        exports["site03-surface.json"] = encode_json(result, pretty=True)
        print(json.dumps(publish(exports)))


if __name__ == "__main__":
    main()
