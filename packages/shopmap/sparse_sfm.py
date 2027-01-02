"""Bounded, relative-scale sparse reconstruction. No calibration pose priors."""
from __future__ import annotations

from time import perf_counter
import cv2
import json
import numpy as np
from scipy.optimize import least_squares
from scipy.sparse import lil_matrix

from .capture import digest, stats, require, validate_sequence
from .multiview import triangulate, hull_fraction, components

MAX_LANDMARKS = 1500


def neighbors(edge, target):
    if edge.i == target:
        return edge.j, edge.pairs
    return edge.i, edge.pairs[:, ::-1]


def reproject(points, k, e):
    p = points @ e[:, :3].T + e[:, 3]
    q = p @ k.T
    return q[:, :2] / np.maximum(p[:, 2:], 1e-9), p[:, 2] > 0


def add_landmarks(edge, views, features, poses, landmarks, indices, cfg):
    a, b = edge.i, edge.j
    p, q = edge.pairs.T
    xyz, valid, err, parallax = triangulate(views[a], views[b], poses[a], poses[b],
                                            features[a].xy[p], features[b].xy[q])
    valid &= (err <= cfg["maxReprojectionPx"]) & (parallax >= cfg["minParallaxDeg"])
    for n in np.flatnonzero(valid):
        if len(landmarks) >= MAX_LANDMARKS:
            break
        keys = [(a, int(p[n])), (b, int(q[n]))]
        if not any(k in indices for k in keys):
            indices.update({k: len(landmarks) for k in keys})
            landmarks.append(xyz[n])


def register(target, edges, views, features, poses, landmarks, indices, cfg):
    candidates, used = {}, set()
    for edge in edges:
        if target not in (edge.i, edge.j):
            continue
        anchor, pairs = neighbors(edge, target)
        if anchor in poses:
            for key, other in pairs:
                index = indices.get((anchor, int(other)))
                if index is not None and index not in used and key not in candidates:
                    candidates[int(key)] = index
                    used.add(index)
    if len(candidates) < 6:
        return None
    xyz = np.array([landmarks[i] for i in candidates.values()])
    uv = features[target].xy[list(candidates)]
    k = views[target].k
    try:
        ok, r, t, support = cv2.solvePnPRansac(xyz, uv, k, None, iterationsCount=500,
                                               reprojectionError=cfg["maxReprojectionPx"], confidence=.999,
                                               flags=cv2.SOLVEPNP_EPNP)
        if not ok or support is None or len(support) < 6:
            return None
        ids = support.ravel()
        r, t = cv2.solvePnPRefineLM(xyz[ids], uv[ids], k, None, r, t)
    except cv2.error:
        return None
    e = np.column_stack([cv2.Rodrigues(r)[0], t])
    reproj, front = reproject(xyz, k, e)
    good = front & (np.linalg.norm(uv-reproj, axis=1) <= cfg["maxReprojectionPx"])
    if good.sum() < 6 or hull_fraction(uv[good], views[target]) < cfg["minHullFraction"]:
        return None
    # A burst or a pure rotation can be resected from another pair. Check
    # baseline against every registered center using the shared PnP inliers.
    def rays(pose):
        offsets = xyz[good] + pose[:, :3].T @ pose[:, 3]
        return offsets / np.maximum(np.linalg.norm(offsets, axis=1, keepdims=True), 1e-12)

    new = rays(e)
    min_cos = np.cos(np.radians(cfg["minParallaxDeg"]))
    if any(np.median(np.sum(new*rays(ref), axis=1)) > min_cos for ref in poses.values()):
        return None
    return e, {(target, key): lm for (key, lm), keep in zip(candidates.items(), good) if keep}


def residuals(views, features, poses, points, indices):
    errors = {}
    for camera, pose in poses.items():
        pairs = [(key, v) for (i, key), v in indices.items() if camera == i]
        desc, ids = np.array(pairs).T
        uv, front = reproject(points[ids], views[camera].k, pose)
        if not front.all() or not np.isfinite(uv).all():
            raise ValueError("INVALID_LANDMARK_DEPTH")
        errors[camera] = np.linalg.norm(features[camera].xy[desc]-uv, axis=1)
    return errors


def bundle(views, features, poses, points, indices):
    """Huber loss. Fix seed pair to remove similarity gauge. Cap work and reject worse solutions."""
    moving = list(poses)[2:]
    if not moving or len(points) < 12:
        return poses, points, dict(status="NOT_RUN", reason="NEED_THIRD_VIEW_AND_12_POINTS")
    parameters = np.r_[np.concatenate([np.r_[cv2.Rodrigues(poses[i][:, :3])[0].ravel(), poses[i][:, 3]]
                                       for i in moving]), points.ravel()]
    offset = 6*len(moving)
    pattern = lil_matrix((2*len(indices), len(parameters)), dtype=int)
    batches = {}
    for r, ((cam, key), pid) in enumerate(indices.items()):
        if cam in moving:
            col = moving.index(cam)*6
            pattern[2*r:2*r+2, col:col+6] = 1
        pattern[2*r:2*r+2, offset+3*pid:offset+3*pid+3] = 1
        batches.setdefault(cam, []).append((r, key, pid))
    batches = {cam: np.array(batch).T for cam, batch in batches.items()}

    def unpack(x):
        refined = poses.copy()
        for i, cam in enumerate(moving):
            v = x[i*6:(i+1)*6]
            refined[cam] = np.column_stack([cv2.Rodrigues(v[:3])[0], v[3:]])
        return refined, x[offset:].reshape(-1, 3)

    def fun(x):
        transforms, xyz = unpack(x)
        residual = np.empty((len(indices), 2))
        for cam, (r, key, pid) in batches.items():
            xy, front = reproject(xyz[pid], views[cam].k, transforms[cam])
            residual[r] = np.where(front[:, None], xy-features[cam].xy[key], 1e4)
        return residual.ravel()

    before = float(np.linalg.norm(fun(parameters)))
    outcome = least_squares(fun, parameters, jac_sparsity=pattern.tocsr(), max_nfev=25, loss="huber", f_scale=1.)
    after = float(np.linalg.norm(outcome.fun))
    take = outcome.success and np.isfinite(after) and after < before and np.max(np.abs(outcome.fun)) < 1000
    meta = dict(status="REFINED" if take else "RETAINED_ORIGINAL", evaluations=outcome.nfev,
                converged=outcome.success, initialL2=before, finalL2=after, fixedSeed=True)
    return (*unpack(outcome.x), meta) if take else (poses, points, meta)


def camera_record(view, pose, errors, frame, calibration, origin):
    return dict(cameraId=view.camera_id, imageId=view.image_id, resolution=list(view.gray.shape[::-1]),
                intrinsicMatrix=view.k.tolist(),
                intrinsicSource=view.intrinsic_source, distortionModel="RECTIFIED_PINHOLE" if
                view.intrinsic_source in ("PUBLISHER_RECTIFIED", "SUPPLIED_INTRINSICS_UNVERIFIED") else "UNMODELED",
                distortionParameters=None,
                **({k: view.metadata[k] for k in ("inputDistortionModel", "inputDistortionParameters")}
                   if "inputDistortionModel" in view.metadata else {}),
                rotation=pose[:, :3].tolist(), translation=pose[:, 3].tolist(),
                worldToCamera=pose.tolist(), cameraToWorld=np.linalg.inv(np.vstack([pose, [0, 0, 0, 1]])).tolist(),
                coordinateFrame=frame, convention="world_to_optical_X_right_Y_down_Z_forward",
                poseConfidence=None, calibrationVersion=calibration, reprojectionStatistics=stats(errors),
                evidenceStatus=origin)


def initialize(views, features, edges, cfg, *, seed_index=0, walk=None):
    """Construct the common tracks before adjustment. No evaluation images or priors."""
    validate_sequence(views)
    require(len(views) == len(features) and len({f.method for f in features}) == 1 and
            all(f.key == v.key for f, v in zip(features, views)), "FEATURE_SCOPE")
    require(all(0 <= e.i < e.j < len(views) and e.key == (
        views[e.i].key, views[e.j].key, features[e.i].method) for e in edges), "EDGE_SCOPE")
    cv2.setRNGSeed(37)
    valid = [e for e in edges if e.relative is not None]
    graph = components(len(views), valid)
    unique = {c.camera_id for c in views}
    report = dict(scaleStatus="RELATIVE_SCALE", scaleVerified=False, physicalAccuracy=None, graph=graph,
                  usableEdges=len(valid), distinctViews=len(unique), attemptedImages=len(views), cameras=[],
                  registeredCameras=0, registeredRatio=0, points=[], reprojectionPx=stats([]),
                  bundleAdjustment=dict(status="NOT_RUN", reason="NO_SEED"), evidenceStatus="MAP_ONLY",
                  status="NO_VALID_BASELINE", coordinateFrame=None)
    if not valid:
        return report, None, {}, np.empty((0, 3)), {}
    if walk:
        from .walk_tracks import seed_score, distribute
        require(len(views) <= walk["local"]["maxImages"] and all(v.reference_e is None for v in views) and
                features[0].method == walk["local"]["method"], "WALK_INPUTS")
        valid.sort(key=seed_score, reverse=True)
    else:
        valid.sort(key=lambda e: -len(e.pairs))
    require(0 <= seed_index < len(valid), "SEED_ORDER")
    seed = valid[seed_index]
    poses = {seed.i: np.eye(3, 4), seed.j: seed.relative}
    indices, landmarks = {}, []
    if walk:
        distribute([seed], views, features, poses, landmarks, indices, cfg, walk["local"]["initialCap"])
    else:
        add_landmarks(seed, views, features, poses, landmarks, indices, cfg)
    while len(poses) < len(unique):
        known = {views[i].camera_id for i in poses}
        options = []
        for target, view in enumerate(views):
            if view.camera_id not in known:
                result = register(target, valid, views, features, poses, landmarks, indices, cfg)
                if result is not None:
                    options.append((target, *result))
        if not options:
            break
        i, pose, new = max(options, key=lambda item: len(item[2]))
        poses[i] = pose
        indices.update(new)
        connected = [edge for edge in valid if i in (edge.i, edge.j) and edge.i in poses and edge.j in poses]
        if walk:
            distribute(connected, views, features, poses, landmarks, indices, cfg, walk["local"]["newCap"])
        else:
            for edge in connected:
                add_landmarks(edge, views, features, poses, landmarks, indices, cfg)
    return report, seed, poses, np.array(landmarks), indices


def finish_map(report, seed, views, features, poses, points, indices, adjustment, walk, start, *, extra=None):
    """Package one map. Optional resected cameras provide neither landmarks nor plane support."""
    if not seed:
        return {**report, "reconstructionMs": (perf_counter()-start)*1000}
    report = dict(report)
    support_poses = poses
    errors = residuals(views, features, poses, points, indices)
    if extra:
        require(not (poses.keys() & extra.keys()), "RESECTION_OVERLAP")
        poses = {**poses, **{i: pair[0] for i, pair in extra.items()}}
        errors.update({i: pair[1] for i, pair in extra.items()})
    solved = [(views[i].key, views[i].k.tolist(), pose.tolist()) for i, pose in poses.items()]
    calibration = digest(json.dumps(solved, allow_nan=False, separators=(",", ":")).encode())
    frame = ["sfm-v1", [v.key for v in views], seed.key, calibration]
    report["coordinateFrame"] = "sfm:"+digest(json.dumps(frame, separators=(",", ":")).encode())
    if walk:
        from .walk_plane import candidate
        report["supportPlane"] = candidate(support_poses, points, indices, walk["plane"], report["coordinateFrame"],
                                           robust=walk.get("robustPlane", False))
        if walk.get("comparePlanes"):
            report["robustPlane"] = candidate(support_poses, points, indices, walk["plane"], report["coordinateFrame"])
    cameras = [camera_record(views[i], p, errors[i], report["coordinateFrame"], calibration,
                             "RESECTED_REVIEW_ONLY" if extra and i in extra else "ESTIMATED_RELATIVE_POSE")
               for i, p in poses.items()]
    seen = np.bincount(list(indices.values()), minlength=len(points))
    report.update(status="SPARSE_CANDIDATE", seedImages=[views[i].image_id for i in [seed.i, seed.j]],
                  multiViewLandmarks=int(np.count_nonzero(seen >= 3)),
                  cameras=cameras, registeredCameras=len(poses), registeredRatio=len(poses)/report["distinctViews"],
                  points=points.tolist(), bundleAdjustment=adjustment, calibrationVersion=calibration,
                  reprojectionPx=stats(np.concatenate(list(errors.values()))), reconstructionMs=(perf_counter()-start)*1000)
    return report


def reconstruct(views, features, edges, cfg, *, seed_index=0, walk=None):
    start = perf_counter()
    report, seed, poses, points, indices = initialize(views, features, edges, cfg, seed_index=seed_index, walk=walk)
    if not seed:
        return {**report, "reconstructionMs": (perf_counter()-start)*1000}
    if walk:
        if walk.get("sharedFocal"):
            from .walk_focus import refine_focus
            from .walk_resection import resect
            adjusted, new, points, info = refine_focus(views, features, poses, points, indices, focal=True)
            extra, log = resect(adjusted, features, new, points, indices, cfg)
            report.update(triangulatingCameras=len(poses), localizedOnly=[views[i].image_id for i in extra],
                          resection=log)
            return finish_map(report, seed, adjusted, features, new, points, indices, info, walk, start, extra=extra)
        from .walk_bundle import refine
        poses, points, adjustment = refine(views, features, poses, points, indices)
    else:
        poses, points, adjustment = bundle(views, features, poses, points, indices)
    return finish_map(report, seed, views, features, poses, points, indices, adjustment, walk, start)
