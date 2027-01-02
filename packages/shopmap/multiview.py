"""Reproducible feature pairs and free relative pose, independent of reference extrinsics."""
from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations
from time import perf_counter

import cv2
import numpy as np

from .capture import require, stats, validate_sequence


@dataclass
class Features:
    key: tuple
    method: str
    xy: np.ndarray
    desc: np.ndarray | None
    ms: float


@dataclass
class Edge:
    key: tuple
    i: int
    j: int
    pairs: np.ndarray
    relative: np.ndarray | None
    report: dict


def extract(view, method, maximum):
    begin = perf_counter()
    if method == "SIFT":
        finder = cv2.SIFT_create(nfeatures=maximum)
    elif method == "ORB":
        finder = cv2.ORB_create(nfeatures=maximum)
    elif method == "AKAZE":
        finder = cv2.AKAZE_create()
    else:
        raise ValueError("FEATURE_METHOD")
    valid = cv2.erode(view.mask.astype(np.uint8), np.ones((19, 19), np.uint8))
    kp, desc = finder.detectAndCompute(view.gray, valid * 255)
    order = sorted(range(len(kp)), key=lambda i: -kp[i].response)[:maximum]
    xy = np.array([kp[i].pt for i in order], dtype=float).reshape(-1, 2)
    return Features(view.key, method, xy, desc[order] if order else None, (perf_counter()-begin)*1000)


def mutual(first, second, ratio):
    if first is None or second is None or min(len(first), len(second)) < 2:
        return np.empty((0, 2), np.int32)
    matcher = cv2.BFMatcher(cv2.NORM_L2 if first.dtype == np.float32 else cv2.NORM_HAMMING)

    def passed(a, b):
        return {m.queryIdx: m.trainIdx for m, n in matcher.knnMatch(a, b, k=2) if m.distance < ratio*n.distance}

    ab = passed(first, second)
    ba = passed(second, first)
    return np.array([(i, j) for i, j in ab.items() if ba.get(j) == i], np.int32).reshape(-1, 2)


def normalize(k, points):
    return cv2.undistortPoints(points.reshape(-1, 1, 2).astype(float), k, None).reshape(-1, 2)


def triangulate(a, b, ea, eb, ua, ub):
    """Both transforms world -> optical. Invalid homogeneous points never pass cheirality."""
    homogeneous = cv2.triangulatePoints(a.k @ ea, b.k @ eb, ua.T, ub.T).T
    valid = np.abs(homogeneous[:, 3]) > 1e-10
    points = homogeneous[:, :3] / np.where(valid, homogeneous[:, 3], 1)[:, None]
    errors, rays = [], []
    for c, e, uv in ((a, ea, ua), (b, eb, ub)):
        optical = points @ e[:, :3].T + e[:, 3]
        positive = optical[:, 2] > 1e-8
        valid &= positive
        pixels = optical @ c.k.T
        errors.append(np.linalg.norm(pixels[:, :2]/np.where(positive, pixels[:, 2], 1)[:, None]-uv, axis=1))
        ray = points + e[:, :3].T @ e[:, 3]
        rays.append(ray / np.maximum(np.linalg.norm(ray, axis=1), 1e-12)[:, None])
    angles = np.degrees(np.arccos(np.clip(np.sum(rays[0]*rays[1], axis=1), -1, 1)))
    return points, valid, np.max(errors, axis=0), angles


def angle_between(a, b):
    return float(np.degrees(np.arccos(np.clip(a @ b / np.linalg.norm(a) / np.linalg.norm(b), -1, 1))))


def pose_difference(ref, estimated):
    return dict(rotationDeg=float(np.degrees(np.arccos(np.clip(
        (np.trace(ref[:, :3].T @ estimated[:, :3])-1)/2, -1, 1)))),
        directionDeg=angle_between(ref[:, 3], estimated[:, 3]))


def compare_reference(a, b, x, y, relative, cfg):
    if a.reference_e is None or b.reference_e is None or a.camera_id == b.camera_id or not len(x):
        return None
    ref_a, ref_b = a.reference_e, b.reference_e
    pts, front, err, deg = triangulate(a, b, ref_a, ref_b, x, y)
    ok = front & (err <= cfg["maxReprojectionPx"]) & (deg >= cfg["minParallaxDeg"])
    r = ref_b[:, :3] @ ref_a[:, :3].T
    ref = np.column_stack([r, ref_b[:, 3] - r @ ref_a[:, 3]])
    return dict(accepted=int(ok.sum()), positive=int(front.sum()), reprojectionPx=stats(err[ok]),
                beforeFilterPx=stats(err[front]),
                relativePoseDifference=pose_difference(ref, relative) if relative is not None else None)


def hull_fraction(points, view):
    if len(points) < 3:
        return 0.
    return cv2.contourArea(cv2.convexHull(points.astype("float32"))) / view.gray.size


def solve_pair(a, b, x, y, cfg):
    """Registration candidates require more than an inlier count or apparent connectivity."""
    result = dict(fInliers=0, hInliers=0, eInliers=0, cheiral=0, usable=0, parallaxDeg=None, hullFraction=0.,
                  reprojectionPx=stats([]))
    empty = np.zeros(len(x), dtype=bool)
    if len(x) < cfg["minMatches"]:
        return result, None, empty, "FEW_MATCHES"
    f, fm = cv2.findFundamentalMat(x, y, cv2.FM_RANSAC, cfg["fThresholdPx"], cfg["ransacConfidence"], 3000)
    h, hm = cv2.findHomography(x, y, cv2.RANSAC, cfg["hThresholdPx"], maxIters=3000, confidence=cfg["ransacConfidence"])
    result["fInliers"] = int(fm.sum()) if f is not None else 0
    result["hInliers"] = int(hm.sum()) if h is not None else 0
    xn, yn = normalize(a.k, x), normalize(b.k, y)
    focal = np.mean([a.k[0, 0], a.k[1, 1], b.k[0, 0], b.k[1, 1]])
    es, mask = cv2.findEssentialMat(xn, yn, np.eye(3), method=cv2.RANSAC, prob=cfg["ransacConfidence"],
                                    threshold=cfg["eThresholdPx"]/focal, maxIters=3000)
    if es is None or mask is None:
        return result, None, empty, "NO_ESSENTIAL_MATRIX"
    result["eInliers"] = int(mask.sum())
    solutions = [cv2.recoverPose(e, xn, yn, np.eye(3), mask=mask.copy()) for e in es.reshape(-1, 3, 3)]
    good, r, t, support = max(solutions, key=lambda s: s[0])
    result["cheiral"] = int(good)
    rel = np.column_stack([r, t])
    _, front, err, deg = triangulate(a, b, np.eye(3, 4), rel, x, y)
    valid = front & (support.ravel() != 0) & (err <= cfg["maxReprojectionPx"])
    result["parallaxDeg"] = float(np.median(deg[valid])) if valid.any() else None
    valid &= deg >= cfg["minParallaxDeg"]
    result.update(usable=int(valid.sum()), reprojectionPx=stats(err[valid]),
                  hullFraction=min(hull_fraction(x[valid], a), hull_fraction(y[valid], b)))
    status = "CANDIDATE"
    if result["hInliers"] >= cfg["homographyDominance"]*max(1, result["eInliers"]):
        status = "PLANAR_OR_ROTATION"
    elif result["fInliers"] < cfg["minMatches"] or result["eInliers"] < cfg["minCheiral"]:
        status = "WEAK_GEOMETRY"
    elif result["usable"] < cfg["minCheiral"]:
        status = "CHEIRALITY_OR_PARALLAX"
    elif result["hullFraction"] < cfg["minHullFraction"]:
        status = "LOCALIZED_MATCHES"
    return result, rel, valid, status


def match_pair(i, j, views, features, cfg, seed, *, matches=None):
    begin = perf_counter()
    a, b = views[i], views[j]
    p, q = features[i], features[j]
    require(a.key == p.key and b.key == q.key and a.scope == b.scope and p.method == q.method, "FEATURE_SCOPE")
    pairs = mutual(p.desc, q.desc, cfg["ratio"]) if matches is None else matches
    x, y = p.xy[pairs[:, 0]], q.xy[pairs[:, 1]]
    elapsed = (perf_counter()-begin)*1000
    cv2.setRNGSeed(seed+i*100+j)
    pose_start = perf_counter()
    try:
        result, relative, valid, status = solve_pair(a, b, x, y, cfg)
    except cv2.error:
        result, relative, valid, status = solve_pair(a, b, x[:0], y[:0], cfg)
        valid = np.zeros(len(pairs), bool)
        status = "NUMERICAL_FAILURE"
    pose_ms = (perf_counter()-pose_start)*1000
    if a.camera_id == b.camera_id:
        status = "REPEATED_POSE"
    if a.gray.shape == b.gray.shape and np.array_equal(a.gray, b.gray):
        status = "EXACT_DUPLICATE"
    report = dict(a=a.image_id, b=b.image_id, status=status, matches=len(pairs),
                  inlierRatio=result["eInliers"]/len(pairs) if len(pairs) else None, **result,
                  matchingMs=elapsed, poseMs=pose_ms, reference=compare_reference(a, b, x, y, relative, cfg))
    return Edge((a.key, b.key, p.method), i, j, pairs[valid], relative if status == "CANDIDATE" else None, report)


def match_sequence(views, method, cfg):
    selection, params = cfg["selection"], cfg["matching"]
    validate_sequence(views)
    cv2.setNumThreads(selection["threads"])
    cv2.setRNGSeed(selection["seed"])
    features = [extract(view, method, params["maxFeatures"]) for view in views]
    edges = [match_pair(i, j, views, features, params, selection["seed"])
             for i, j in combinations(range(len(views)), 2)]
    return features, edges


def components(n, edges):
    sets = [{i} for i in range(n)]
    for edge in edges:
        if edge.relative is None:
            continue
        left = next(s for s in sets if edge.i in s)
        right = next(s for s in sets if edge.j in s)
        if left != right:
            left.update(right)
            sets.remove(right)
    return [sorted(s) for s in sorted(sets, key=lambda s: -len(s))]
