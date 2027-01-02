"""Test a camera installation prior without changing published Site03 calibration or other evaluators."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2
import psutil

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import ROOT, PROTOCOL, digest, protocol, require
from packages.shopmap.conditional_pose import conditional_fit
from packages.shopmap.conditional_evidence import timed_views, review_grid, repeat_cells, held_depth_pairs
from packages.shopmap.rig_consensus import CORRECTION, REPORTS, check_protocol
from packages.shopmap.rig_evaluation import agreement, evaluation_pairs, score
from packages.shopmap.rig_pose import forest
from packages.shopmap.rig_refinement import training_matches
from packages.shopmap.review_export import build_review, gltf, svg, revision, stable_voxels
from packages.shopmap.sparse_sfm import camera_record
from scripts.spatial_refine import fit_edges

PLAN = PROTOCOL.with_name("spatial-site03-centres-v1.json")
PIN = "50c5097e8b78da0f796bbe5f7733a78bf35e3c0b602e3460b15e47aa57f09f28"


def study():
    raw = PLAN.read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN, "CONDITIONAL_PLAN")
    policy = json.loads(raw)
    parent = (REPORTS/"rig_consensus.json").read_bytes().replace(b"\r\n", b"\n")
    cfg = protocol()
    scope = cfg["scope"]
    require(digest(parent) == policy["parentLF"] and json.loads(parent)["scope"] == scope and
            policy["datasetId"] == scope["datasetId"] and policy["sessionId"] == scope["sessionId"] and
            policy["storeId"] == scope["siteId"], "CONDITIONAL_PARENT")
    criteria, _, previous = check_protocol(json.loads(CORRECTION.read_bytes()), scope)
    fit, held = policy["fit"], policy["held"]
    require(fit == cfg["selection"]["frames"] and set(previous) <= set(fit+policy["otherStudies"])
            and len(set(fit+policy["otherStudies"]+held)) == 24 and
            [f//125 for f in held] == [0, 1, 2, 3], "CONDITIONAL_SPLIT")
    return policy, cfg, criteria


def export(first, poses, name, grid, groups, site):
    keys = sorted(poses)
    version = revision([name, PIN, site.metrics["sceneCalibration"],
                        [(first[i].key, poses[i].tolist()) for i in keys]])
    frame = "conditional:"+version
    cameras = [camera_record(first[i], poses[i], [], frame, version, "CONDITIONAL_POSE_CANDIDATE") for i in keys]
    cloud = stable_voxels(groups, grid["bounds"], grid["cellSize"])
    refs = [site.metrics["manifest"], PIN, site.metrics["sceneCalibration"], *site.metrics["videos"].values(),
            *site.metrics["calibrationPins"].values()]
    scope = dict(datasetId=site.doc["dataset_id"], storeId=site.doc["site_id"], sessionId=site.doc["session_id"])
    review = build_review(scope, grid, cloud, cameras, refs, frame, "ASSUMED_SCALE", version)
    review.pop("geometryVersion")
    review.update(scaleSource="PUBLISHER_CENTRES_AND_STEREO", axes="conditional +Z up", model=name)
    review["geometryVersion"] = revision(review)
    summary = {k: review[k] for k in ("geometryVersion", "calibrationVersion", "coordinateFrame", "scaleSource")}
    summary.update(cameras=[c["cameraId"] for c in cameras], displayed=cloud["displayed"],
                   candidateVoxels=cloud["candidateVoxels"])
    return summary, {"conditional-review.json": encode_json(review), "conditional.gltf": encode_json(gltf(review)),
                     "conditional.svg": svg(review)}


def run(workspace, shopmap, save):
    begin, cpu = perf_counter(), process_time()
    policy, cfg, criteria = study()
    parent, stereo = cfg["matching"], cfg["calibrated"]
    cv2.setNumThreads(criteria["threads"])
    cv2.setRNGSeed(criteria["seed"])
    site = Site03(workspace, shopmap)
    bounds = site.doc["layout"]["floor_extent_m"]
    train = timed_views(site, policy["fit"], stereo, criteria)
    first = [frames[0] for frames in train[0]]
    start = perf_counter()
    raw = training_matches(first, None, criteria)
    _, links = fit_edges(first, raw, train[3], criteria, parent)
    component = forest(len(first), links)[0]
    local, tree, _ = component
    fitted = perf_counter()
    models = dict(publisher={i: first[i].reference_e for i in local}, optical=local)
    print("Cameras", list(local), "edges", len(links), flush=True)
    records = {}
    for name in ("fixed", "regularized"):
        models[name], records[name] = conditional_fit(first, component, links, train[3], policy["ablation"],
                                                       criteria, movable=name == "regularized")
        print(name, records[name]["eligible"], records[name]["rejectedBy"], flush=True)
    chosen = next((name for name in records if records[name]["eligible"]), None)
    optimized = perf_counter()
    files, grid_scores, train_grids, asset = {}, {}, {}, None
    for name, poses in models.items():
        if name == "optical":
            continue  # No world orientation or ground plane.
        grid, record, projected = review_grid(train, poses, stereo, bounds)
        train_grids[name] = grid
        grid_scores[name] = dict(fit=record["allFrames"], fitLeaveOneOut=record["leaveOneCameraOut"])
        if name == chosen:
            asset, files = export(first, poses, name, grid, projected, site)
        del projected
    fit_pins = {v.image_id: v.source_hash for frames in train[0] for v in frames}
    del train
    score_start = perf_counter()
    held = timed_views(site, policy["held"], stereo, criteria)
    flat = [f for group in held[0] for f in group]
    require(len(site.rasters.by_slot) == 2*(len(fit_pins)+len(flat)), "CONDITIONAL_RASTER_SLOTS")
    pairs = evaluation_pairs(first, flat, parent)
    scores = {}
    for name, poses in models.items():
        rows = score(first, pairs, raw, [(poses, tree, [])], parent)
        total = agreement(rows)
        supporting = [r for r in rows if r["candidate"]]
        depth = held_depth_pairs(first, poses, pairs, held[3], criteria)
        require(total["all"]["matches"] == depth["totals"]["matches"] and
                total["all"]["candidate"] == depth["totals"]["accepted"], "SCORE_DENOMINATOR")
        scores[name] = dict(agreement=total, depth=depth, pairs=[
            dict(cameras=r["cameras"], **r["candidate"]) for r in supporting])
        if name == "publisher":
            scores[name]["fullReference"] = [dict(cameras=r["cameras"], frames=r["frames"], **r["reference"])
                                               for r in rows]
        if name != "optical":
            grid, record, projected = review_grid(held, poses, stereo, bounds)
            grid_scores[name].update(held=record["allFrames"], repeat=repeat_cells(train_grids[name], grid))
            del projected
        print(name, total["separated"], depth["totals"], flush=True)
    mem = psutil.Process().memory_info()
    result = dict(schemaVersion=policy["schemaVersion"], scope=cfg["scope"], sourceMode="real",
                  evidenceStatus="MAP_ONLY", releaseState="RESEARCH_ONLY", binding="UNBOUND",
                  physicalAccuracy=None, scaleVerified=False, protocolLF=PIN, parentLF=policy["parentLF"],
                  fit=policy["fit"], held=policy["held"], primaryImages=len(fit_pins)+len(flat), stereoPairs=48,
                  sourceChecksums={**fit_pins, **{f.image_id: f.source_hash for f in flat}},
                  rectifiedGrayDigests=site.rasters.by_slot, edges=len(links), component=[first[i].camera_id for i in sorted(local)],
                  isolated=[f.camera_id for i, f in enumerate(first) if i not in local], selected=chosen,
                  optimization=records, scores=scores, geometry=asset, grids=grid_scores,
                  limitations=policy["limitations"], artifacts={k: dict(sha256=digest(v), bytes=len(v))
                                                              for k, v in files.items()},
                  runtime=dict(wallSeconds=perf_counter()-begin, cpuSeconds=process_time()-cpu,
                               peakRSS=getattr(mem, "peak_wset", None), opencv=cv2.__version__,
                               loadSeconds=start-begin, matchSeconds=fitted-start, fitSeconds=optimized-fitted,
                               projectionSeconds=score_start-optimized, scoreSeconds=perf_counter()-score_start))
    files["conditional.json"] = encode_json(result, pretty=True)
    print(result["runtime"])
    if save:
        print(json.dumps(publish(files)))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    run(args.source, args.shopmap, not args.no_save)
