"""Report aggregation for bounded image registration, with and without pose priors."""
from __future__ import annotations

from collections import Counter
from itertools import combinations
import json
from pathlib import Path
import subprocess
from time import perf_counter

import cv2
import numpy as np

from .capture import ROOT, digest, file_sha, inspect_images, stats, require
from .coverage import grid_evaluation
from .multiview import match_sequence
from .repeatability import holdout, stable_medians, stable_trial, tilted_floor
from .review_export import build_review, revision, stable_voxels
from .sparse_sfm import camera_record, reconstruct
from .stereo_depth import measure_depth
from .stereo_graph import solve_star

CACHES = {
    "Crop/VGGT-Height": "e4fd4fd36287333bc0871db308a25234d627a00d78f9a15679173721f14bfe61",
    "Stereo-ShopMap": "3e089112a5e59b339e75634a4d7d93e94c143143f8bedca8ab340072b33e54cd",
}


def existing_review(site):
    summaries, maps = [], {}
    for variant, pin in CACHES.items():
        file = site.site / variant / "scene.json"
        if site.video_only or not file.exists():
            summaries.append(dict(variant=variant, status="BLOCKED_DATA"))
            continue
        require(file_sha(file) == pin, "CACHED_SCENE_PIN")
        raw = subprocess.check_output(["node", str(ROOT / "scripts/shopmap.mjs"), "site03", str(file)],
                                      cwd=ROOT, timeout=15)
        m = json.loads(raw)["map"]
        require(m["map_version"] == pin and m["validation_status"] == "MAP_ONLY", "CACHED_MAP_SCOPE")
        overlaps = []
        for a, b in combinations(m["obstacles"], 2):
            r, s = a["rect"], b["rect"]
            area = max(0, min(r[2], s[2])-max(r[0], s[0]))*max(0, min(r[3], s[3])-max(r[1], s[1]))
            if area > 1e-6:
                overlaps.append(dict(objects=[a["id"], b["id"]], iou=area/(
                    (r[2]-r[0])*(r[3]-r[1])+(s[2]-s[0])*(s[3]-s[1])-area)))
        summaries.append(dict(variant=variant, status="MAP_ONLY", source="CACHED_RECONSTRUCTION",
                              geometryVersion=pin, calibrationVersion=m["calibration_version"],
                              extentType="MODEL_BOUNDS_NOT_VERIFIED_BOUNDARY", objects=len(m["obstacles"]),
                              shelves=len(m["shelves"]), cameras=len(m["cameras"]), overlaps=overlaps,
                              quality=m["geometry_confidence"], assumedDepth=sum(o["assumed_depth"] for o in m["obstacles"])))
        # Only versioned, normalized fields for local review. No paths, filenames or untrusted source strings.
        maps[variant] = {k: m[k] for k in ("store_id", "map_version", "calibration_version", "coordinate_system",
                                            "scale_verified", "provenance", "validation_status", "cameras", "obstacles",
                                            "floor_geometry", "camera_visibility", "geometry_confidence")}
    return summaries, maps


def summarize(views, features, edges, cfg, *, seed_trials=1, walk=None):
    usable = sum(e.relative is not None for e in edges)
    trials = [reconstruct(views, features, edges, cfg, seed_index=i, walk=walk)
              for i in range(min(seed_trials, max(1, usable)))]
    result = max(trials, key=lambda r: (r["registeredCameras"], r.get("multiViewLandmarks", 0), len(r["points"])))
    if seed_trials > 1:
        result["initializations"] = [dict(seed=r.get("seedImages", []), registered=r["registeredCameras"],
                                         multiView=r.get("multiViewLandmarks", 0), points=len(r["points"]))
                                     for r in trials]
        result["reconstructionMs"] = sum(r["reconstructionMs"] for r in trials)
    solved = {c["cameraId"] for c in result["cameras"]}
    cross = [e for e in edges if views[e.i].camera_id != views[e.j].camera_id]
    matches = sum(e.report["matches"] for e in cross)
    inliers = sum(e.report["eInliers"] for e in cross)
    total = sum(f.ms for f in features) + sum(e.report["matchingMs"]+e.report["poseMs"] for e in edges)
    graph = sorted({tuple(sorted((views[e.i].camera_id, views[e.j].camera_id))) for e in cross if e.relative is not None})
    result.update(registeredImages=[c["imageId"] for c in result["cameras"]],
                  registrationPerInput=len(solved)/len(views), featureCount=sum(len(f.xy) for f in features),
                  pairCounts=dict(Counter(e.report["status"] for e in edges)), distinctEdges=graph,
                  crossPoseMatches=matches, crossPoseEInliers=inliers, eInlierFraction=inliers/matches if matches else None,
                  referenceAccepted=(sum(e.report["reference"]["accepted"] for e in edges if e.report["reference"])
                                     if any(e.report["reference"] for e in edges) else None),
                  unregisteredCameras=sorted({v.camera_id for v in views} - solved),
                  summedStageMs=total+result["reconstructionMs"], pointCount=len(result["points"]))
    return result


def compact(result):
    return {k: v for k, v in result.items() if k not in ("cameras", "points", "graph", "calibrationVersion")}


def method_analysis(views, cfg, sizes, *, affine=None, controls=None, walk=None, probe_centers=None):
    methods, traces, sift = {}, {}, None
    selected = list(cfg["matching"]["methods"])
    if affine:
        selected.append(affine["method"])
    if walk:
        selected.append(walk["local"]["method"])
    for method in selected:
        seeds = 1
        if method == "AFFINE_ROOTSIFT":
            from .affine_sfm import affine_sequence
            f, edges, xy = affine_sequence(views, cfg, affine)
            seeds = affine["maxSeedTrials"]
            if controls is not None:
                controls[method] = xy
        else:
            if method == "WALK_ROOTSIFT":
                from .walk_tracks import sequence
                f, edges = sequence(views, cfg, sift[0] if sift else None)
                seeds = walk["local"]["maxSeeds"]
            else:
                f, edges = match_sequence(views, method, cfg)
            if controls is not None:
                from .affine_sfm import raw_controls
                controls[method] = raw_controls(f, cfg["matching"]["ratio"])
        if method == "SIFT":
            sift = f, edges
        if probe_centers is not None:
            probe_centers[method] = [feature.xy for feature in f]
        results = [summarize(views[:n], f[:n], [e for e in edges if e.j < n], cfg["matching"], seed_trials=seeds,
                             walk=walk if method == "WALK_ROOTSIFT" else None)
                   for n in sizes]
        methods[method] = dict(prefixes=[compact(record) for record in results],
                               perImageFeatures=[len(item.xy) for item in f],
                               extractionMs=stats([item.ms for item in f]),
                               matchingMs=stats([e.report["matchingMs"] for e in edges]),
                               poseMs=stats([e.report["poseMs"] for e in edges]))
        traces[method] = dict(solutions=results, pairs=[e.report for e in edges])
    return methods, traces, sift


def capture_selection(traces, preview=None, *, index=0):
    """Return the protocol winner separately from the requested walk preview."""
    def rank(method):
        result = traces[method]["solutions"][index]
        return result["registeredCameras"], result.get("multiViewLandmarks", 0), result["pointCount"]

    winner = max(traces, key=rank)
    selected = preview if preview and rank(preview)[0] == rank(winner)[0] else winner
    return winner, selected


def capture_report(views, cfg, intake, *, affine=None, controls=None, walk=None):
    rows = inspect_images(views)
    # Exact copies can otherwise join the seed through a third image in PnP.
    # Retain all attempts for audit and only give unique decoded rasters a vote.
    submitted = len(rows) + len(intake.get("failed", []))
    unique_rows = [row for row in rows if row["duplicateOf"] is None]
    views = [v for v, row in zip(views, rows, strict=True) if row["duplicateOf"] is None]
    simulation = intake.get("example") == "R12_WALK"
    require(not simulation or (walk and len(views) == 20 and all(v.image_id == f"simulation-{i:02d}"
            for i, v in enumerate(views))), "WALK_EXAMPLE")
    report = dict(schemaVersion="capture.quality.v1", intake=intake, images=rows, sourceMode="synthetic" if simulation else "real",
                  submitted=submitted, uniqueImages=len(views), duplicatesExcluded=len(rows)-len(views),
                  solverImageIds=[v.image_id for v in views], registrationPerSubmitted=0.,
                  evidenceStatus="LOCAL_REVIEW_ONLY", releaseState="RESEARCH_ONLY", cameraPosesVerified=False)
    report.update(selection="most registered unique rasters, then three-view landmarks, then all landmarks, descriptive only",
                  previewPolicy="PROTOCOL_WINNER")
    if walk:
        from .walk_tracks import PIN
        require(len(views) <= walk["local"]["maxImages"], "WALK_LOCAL_IMAGES")
        report.update(walkProtocol=PIN, previewPolicy="WALK_IF_EQUAL_REGISTRATION")
        if walk.get("sharedFocal"):
            from .walk_focus import PIN as focus_pin
            require(not simulation and all(v.intrinsic_source == "ESTIMATED_INTRINSICS" and
                    v.gray.shape == views[0].gray.shape and np.array_equal(v.k, views[0].k) and
                    v.reference_e is None for v in views), "SHARED_LENS_REQUIRED")
            report.update(focusProtocol=focus_pin, lensAssumption="SAME_CAMERA_NO_ZOOM")
    if not views:
        report.update(status="NO_VALID_IMAGES", advice=["Chụp lại ảnh hỏng hoặc thiếu."])
        return report, {}, None
    methods, traces, _ = method_analysis(views, cfg, [len(views)], affine=affine, controls=controls, walk=walk)
    winner, selected = capture_selection(traces, walk["local"]["method"] if walk else None)
    result = traces[selected]["solutions"][0]
    advice = [f"{r['imageId']} · Trùng ảnh {r['duplicateOf']}. Bước sang bên để chụp một góc khác."
              for r in rows if r["duplicateOf"]]
    advice.extend(f"{r['imageId']} · Kiểm tra lại tệp nguồn." for r in intake.get("failed", []))
    for i, row in enumerate(unique_rows):
        row["intrinsics"] = views[i].intrinsic_source
        row["maxFeatures"] = max(m["perImageFeatures"][i] for m in methods.values())
        row["registered"] = row["imageId"] in result["registeredImages"]
        if not any(m["perImageFeatures"][i] >= cfg["matching"]["minMatches"] for m in methods.values()):
            row["flags"].append("FEW_FEATURES")
        if row["flags"]:
            advice.append(f"{row['imageId']} · Kiểm tra độ nét, độ sáng và chụp thêm chi tiết riêng biệt.")
    seed = set(result.get("seedImages", []))
    for comp in result["graph"]:
        if any(views[i].image_id in seed for i in comp):
            continue
        names = ", ".join(views[i].image_id for i in comp)
        advice.append(f"{names} · Chụp thêm góc nối với cụm chính, bước ngang và giữ chi tiết chung.")
    if result["registeredCameras"] < len(views):
        advice.append("Chụp hai đầu lối đi và góc chéo mặt kệ. Di chuyển máy giữa các ảnh.")
    links = [{k: p[k] for k in ("a", "b", "status", "matches", "eInliers", "hInliers", "usable",
                                   "parallaxDeg", "hullFraction")} for p in traces[selected]["pairs"]]
    if any(e["status"] == "PLANAR_OR_ROTATION" for e in links):
        advice.append("Cảnh phẳng hoặc xoay máy tại chỗ. Chụp chéo để thấy mặt trước và cạnh kệ ở nhiều độ sâu.")
    report.update(status=result["status"], candidates=methods, protocolWinner=winner, selected=selected, advice=advice,
                  overlap=links, coordinateFrame=result["coordinateFrame"], scaleStatus="RELATIVE_SCALE",
                  scaleVerified=False, calibrationVersion=result.get("calibrationVersion"),
                  registrationPerSubmitted=result["registeredCameras"]/submitted,
                  graph=[[views[i].image_id for i in group] for group in result["graph"]],
                  missing="Không xác định biên cửa hàng, tỷ lệ hoặc vùng khuất khi thiếu mốc độc lập.")
    if not result["points"]:
        return report, traces, None
    cloud = dict(displayed=len(result["points"]), samples=result["points"], columns=["x", "y", "z"])
    scope = dict(datasetId="r12-image-walk" if simulation else "local-capture", storeId=None,
                 sessionId=intake["collectionId"])
    if "supportPlane" in result:
        scope["supportPlane"] = result["supportPlane"]
    review = build_review(scope, None,
                          cloud, result["cameras"], [intake["manifestChecksum"]]+[v.source_hash for v in views],
                          result["coordinateFrame"], "RELATIVE_SCALE", result["calibrationVersion"])
    report["geometryVersion"] = review["geometryVersion"]
    return report, traces, review


def evaluate_site(site, cfg):
    begin = perf_counter()
    views, rigs = site.load(stereo=True)
    intake = inspect_images(views)
    sizes = cfg["selection"]["prefixSizes"]
    require(len(views) == max(sizes), "PREFIX_DENOMINATOR")
    load_ms = (perf_counter()-begin)*1000
    methods, traces, sift = method_analysis(views, cfg, sizes)
    stable = stable_medians(views)
    variants = {}
    for affine in [False, True]:
        features, edges = stable_trial(stable, cfg, affine)
        variant = summarize(stable, features, edges, cfg["matching"])
        variants[features[0].method] = compact(variant)
    bounds = site.doc["layout"]["floor_extent_m"]
    depth = [list(measure_depth(rig, cfg["calibrated"])) for rig in rigs]
    grid, cover = grid_evaluation(views, rigs, depth, cfg["calibrated"], bounds)
    hold = holdout(views, *sift, cfg["matching"])
    star = solve_star(views, *sift, depth, cfg["matching"])
    surfaces = tilted_floor(views, depth, bounds, cfg["calibrated"])
    cache_summary, maps = existing_review(site)
    start = perf_counter()
    cloud = stable_voxels(depth, bounds, cfg["calibrated"]["cellSize"], cfg["calibrated"]["minCellPoints"])
    measurement = site.metrics
    calibration = revision([measurement["sceneCalibration"], measurement["calibrationPins"], site.info["K"]])
    poses = [camera_record(view, view.reference_e, [], "dataset_world", calibration, "PUBLISHER_PRIOR_UNVERIFIED")
             for view in views if view.frame == cfg["selection"]["frames"][0]]
    source = [measurement["manifest"], cfg["scope"]["shopMapInput"], *measurement["videos"].values()]
    scope = dict(datasetId=site.doc["dataset_id"], storeId=site.doc["site_id"], sessionId=site.doc["session_id"])
    review = build_review(scope, grid, cloud, poses, source, "dataset_world", "ASSUMED_SCALE", calibration)
    review_ms = (perf_counter()-start)*1000
    header = dict(schemaVersion="spatial.experiment.v1", releaseState="RESEARCH_ONLY", physicalSyncVerified=False,
                  physicalAccuracy=None, scaleVerified=False, secondaryUse="MAP_ONLY", scope=cfg["scope"],
                  geometryVersion=review["geometryVersion"], calibrationVersion=calibration)
    methods_report = dict(**header, selection=cfg["selection"], sourceMode="real", methodResults=methods,
                          auxiliaryEyeFrames=sum(len(r.pairs) for r in rigs), inputQuality=intake,
                          intake=measurement, imageLoadMs=load_ms, temporalMedianExperiments=variants,
                          stereoGraph={k: v for k, v in star.items() if k not in ("cameras", "pairwisePoints")},
                          stereoGraphCameras=len(star.get("cameras", [])),
                          stereoGraphPoints=len(star.get("pairwisePoints", [])),
                          limitations=["FIXED_VIEWS", "NO_CAD", "NO_SURVEY", "STATIC_FOREGROUND_POSSIBLE",
                                       "RANSAC_REPEATABILITY_IS_NOT_GROUND_TRUTH", "NOT_A_PHONE_CAPTURE"])
    registration = dict(**header, publisherPriorCount=len(poses), cameraPairs=hold, stereoCoverage=cover,
                        firstFramePlaneOnLaterFrames=surfaces, rawReprojectionAgainstSurvey=None,
                        depthMs=stats([e.metrics["depthMs"] for group in depth for e in group]))
    quality = dict(**header, **{k: v for k, v in cloud.items() if k != "samples"}, existingMaps=cache_summary,
                   boundaries=None, floorPlanIoU=None, scaleError=None, independentCAD=None, shelfLocalizationError=None,
                   reviewGeometryMs=review_ms, condition="The multi-view floor layer requires two stereo rigs near "
                   "nominal Z=0. The cloud accepts one rig at two or more times, Z in [-0.5,3.5). "
                   "Unknown areas and closer depth are not aisle, wall or shelf annotations.")
    traces["exploratoryStar"] = star
    return methods_report, registration, quality, traces, review, maps
