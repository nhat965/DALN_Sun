"""Pose scoring lives outside the renderer and the reconstruction code."""
from __future__ import annotations

import numpy as np

from .capture import stats, require


def centre(e):
    return -e[:, :3].T @ e[:, 3]


def rotation_error(a, b):
    c = (np.trace(a @ b.T)-1)/2.
    return float(np.rad2deg(np.arccos(np.clip(c, -1., 1.))))


def synthetic_metrics(views, truth, result):
    """Compare in seed-baseline units. Only the first camera fixes orientation and origin."""
    require(len(views) == len(truth) and all(v.reference_e is None for v in views) and
            all(v.image_id == f"simulation-{i:02d}" for i, v in enumerate(views)), "WALK_SCORE_SCOPE")
    ref = {v.image_id: e for v, e in zip(views, truth, strict=True)}
    solved = {c["imageId"]: np.asarray(c["worldToCamera"]) for c in result["cameras"]}
    include = ("status", "registeredCameras", "registeredRatio", "seedImages", "pointCount",
               "multiViewLandmarks", "usableEdges", "reprojectionPx", "bundleAdjustment",
               "summedStageMs", "reconstructionMs", "initializations", "eInlierFraction")
    score = {k: result[k] for k in include if k in result}
    require(len(solved) == result["registeredCameras"] and set(solved) <= set(ref), "WALK_CAMERA_SCOPE")
    score.update(attempted=len(views), unregistered=sorted(set(ref)-set(solved)),
                 poseError=None, plane=None)
    if not solved:
        return score
    first, other = result["seedImages"]
    require(first != other and np.allclose(solved[first], np.eye(3, 4)) and
            np.isclose(np.linalg.norm(centre(solved[other])), 1.), "WALK_SEED_GAUGE")
    alignment = ref[first][:, :3]
    origin = centre(ref[first])
    baseline = np.linalg.norm(centre(ref[other])-origin)
    require(baseline > 1.e-6, "WALK_REFERENCE_CENTRES")
    angles, offsets = [], []
    for key, e in solved.items():
        r = ref[key][:, :3] @ alignment.T
        xyz = alignment @ (centre(ref[key])-origin)/baseline
        angle = rotation_error(r, e[:, :3])
        offset = float(np.linalg.norm(centre(e)-xyz))
        if key == other:
            seed_error = dict(orientationDeg=angle, centreBaselineUnits=offset)
        elif key != first:
            angles.append(angle)
            offsets.append(offset)
    score["poseError"] = dict(seedSecond=seed_error, nonSeedOrientationDeg=stats(angles),
                              nonSeedCentreBaselineUnits=stats(offsets))
    if "supportPlane" in result:
        p = result["supportPlane"]
        score["plane"] = {"status": p["status"], "reason": p["reason"], "supportCandidates": p["supportCandidates"]}
        if p["status"] == "SUPPORT_CANDIDATE":
            true_up = alignment[:, 2]
            normal = np.array(p["normal"])
            tilt = float(np.degrees(np.arccos(np.clip(normal @ true_up, -1., 1.))))
            height_error = abs(float(origin[2]/baseline)-p["offset"])
            pts = np.asarray(result["points"])[p["supportIndices"]]
            residuals = np.abs(pts @ true_up+origin[2]/baseline)
            score["plane"].update(tiltDeg=tilt, seedHeightErrorBaselineUnits=height_error,
                                  distanceToZ0BaselineUnits=stats(residuals))
    return score


def synthetic_record(collection, views, poses, groups, prefixes):
    """Do not sum timings of shared stages or count prefixes as independent images."""
    results = {}
    for method, solutions in groups.items():
        require([r["attemptedImages"] for r in solutions] == prefixes, "WALK_PREFIXES")
        results[method] = [synthetic_metrics(views[:n], poses[:n], result)
                           for n, result in zip(prefixes, solutions, strict=True)]
    return dict(collectionHash=collection, inputChecksums=[v.source_hash for v in views],
                intrinsics=views[0].intrinsic_source, K=views[0].k.tolist(), methods=results)
