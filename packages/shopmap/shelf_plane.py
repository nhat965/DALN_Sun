"""Bounded optical shelf-transfer diagnostics. A front surface is a candidate, never a stock location."""
from __future__ import annotations

import cv2
import numpy as np
from scipy.spatial import cKDTree

from .capture import require, stats
from .multiview import hull_fraction, triangulate
from .rig_pose import homogeneous, relative


def rays(k, pixels):
    return np.c_[pixels, np.ones(len(pixels))] @ np.linalg.inv(k).T


def transfer(h, xy):
    q = np.c_[xy, np.ones(len(xy))] @ h.T
    good = np.isfinite(q).all(axis=1) & (np.abs(q[:, 2]) > 1e-9)
    pixels = np.full((len(q), 2), np.nan)
    pixels[good] = q[good, :2]/q[good, 2:]
    return pixels


def symmetric_error(h, x, y):
    """Maximum transfer error in the original two rectified rasters."""
    if not np.isfinite(h).all() or abs(np.linalg.det(h)) < 1.e-10:
        return np.full(len(x), np.inf)
    a = np.linalg.norm(transfer(h, x)-y, axis=1)
    b = np.linalg.norm(transfer(np.linalg.inv(h), y)-x, axis=1)
    return np.nan_to_num(np.maximum(a, b), nan=np.inf)


def roi_mask(points, polygon):
    ring = np.array(polygon, dtype=np.float32)
    require(3 <= len(ring) <= 12 and ring.shape == (len(ring), 2) and np.isfinite(ring).all()
            and cv2.isContourConvex(ring) and cv2.contourArea(ring) > 0, "SHELF_POLYGON")
    return np.array([cv2.pointPolygonTest(ring, tuple(p), False) >= 0 for p in points], dtype=bool)


def separated(xy, checks):
    """Both camera coordinates must be distant from *all* supplied calibration or fitting inputs."""
    require(xy.shape == (len(xy), 4) and checks.shape == (len(checks), 4), "SHELF_COORDINATES")
    return ((cKDTree(checks[:, :2]).query(xy[:, :2])[0] > 4.) &
            (cKDTree(checks[:, 2:]).query(xy[:, 2:])[0] > 4.))


def compare(h, xy, limit):
    e = symmetric_error(h, xy[:, :2], xy[:, 2:])
    accepted = e <= limit
    return dict(matches=len(e), supported=int(accepted.sum()), invalid=int((~np.isfinite(e)).sum()),
                transferPx=stats(e[np.isfinite(e)]), supportedPx=stats(e[accepted]))


def intersect(k, pose, pixels, q):
    """q.X=1 in source optical space. Return points in the same component as the source pose."""
    v = rays(k, pixels)
    denom = v @ q
    require((denom > 1e-8).all(), "SHELF_BEHIND_CAMERA")
    inv = np.linalg.inv(homogeneous(pose))
    return (v/denom[:, None]) @ inv[:3, :3].T + inv[:3, 3]


def fit_surface(a, b, pose_a, pose_b, xy, cfg, parent):
    """Fit the plane-induced mapping Kb (R + t q^T) Ka^-1, and a free homography baseline."""
    require(a.scope == b.scope and a.camera_id != b.camera_id and a.frame == b.frame and
            a.intrinsic_source == b.intrinsic_source and xy.shape == (len(xy), 4) and
            np.isfinite(xy).all() and 0 < len(xy) <= 20000, "SHELF_VIEW_SCOPE")
    minimum, limit = cfg["minimumSupports"], cfg["fitTolerancePx"]
    require(12 <= minimum <= len(xy) and 0 < limit <= 8 and 1 <= cfg["hypotheses"] <= 5000, "SHELF_SUPPORT")
    x, y = np.ascontiguousarray(xy[:, :2]), np.ascontiguousarray(xy[:, 2:])
    t = relative(pose_a, pose_b)
    require(np.linalg.norm(t[:, 3]) > 1.e-6, "SHELF_NO_BASELINE")
    xyz, front, err, angle = triangulate(a, b, np.eye(3, 4), t, x, y)
    valid = front & (err <= parent["maxReprojectionPx"]) & (angle >= parent["minParallaxDeg"])
    indices = np.flatnonzero(valid)
    require(len(indices) >= minimum, "SHELF_TRIANGULATION")
    inv = np.linalg.inv(a.k)
    bearings = rays(a.k, x)

    def induced(q):
        return b.k @ (t[:, :3] + np.outer(t[:, 3], q)) @ inv

    def score(q):
        h = induced(q)
        e = symmetric_error(h, x, y)
        positive = bearings @ q
        target_z = bearings @ t[2, :3] + t[2, 3]*positive
        ok = valid & (e <= limit) & (positive > 1e-8) & (target_z > 1e-8)
        return (int(ok.sum()), -float(e[ok] @ e[ok])), ok, h

    rng = np.random.default_rng(cfg["seed"])
    best = None
    for _ in range(cfg["hypotheses"]):
        sample = xyz[rng.choice(indices, 3, replace=False)]
        if abs(np.linalg.det(sample)) < 1.e-9:
            continue
        q = np.linalg.solve(sample, np.ones(3))
        rank, ok, _ = score(q)
        if best is None or rank > best[0]:
            best = rank, ok, q
    require(best is not None and best[0][0] >= minimum, "SHELF_NO_CONSENSUS")
    _, ok, q = best
    # Minimize linear plane residual on inliers only. Reject a refit that loses support.
    for _ in range(3):
        candidate = np.linalg.lstsq(xyz[ok], np.ones(ok.sum()), rcond=None)[0]
        rank, keep, _ = score(candidate)
        if rank <= best[0]:
            break
        best, ok, q = (rank, keep, candidate), keep, candidate
    extent = min(hull_fraction(x[ok], a), hull_fraction(y[ok], b))
    require(extent >= cfg["minHullFraction"], "SHELF_LOCAL_SUPPORT")
    cv2.setRNGSeed(cfg["seed"])
    h, _ = cv2.findHomography(x[valid], y[valid], cv2.RANSAC, limit,
                               maxIters=cfg["hypotheses"], confidence=.999)
    require(h is not None and np.isfinite(h).all() and abs(np.linalg.det(h)) > 1e-10, "SHELF_APPEARANCE")
    return {"plane": induced(q), "appearance": h}, q, dict(
        candidates=len(x), triangulated=len(indices), planeInliers=int(ok.sum()), hull=extent,
        planeEquation="q dot source_optical_X = 1", q=q.tolist(), inlierReprojectionPx=stats(err[ok]),
        inlierParallaxDeg=stats(angle[ok]), evidenceStatus="MAP_ONLY", scaleVerified=False)


def region_geometry(a, b, pose_a, pose_b, models, q, areas):
    results = []
    for item in areas:
        pixels = np.array(item["corners"], dtype=float)
        require(pixels.shape == (4, 2) and roi_mask(pixels, pixels).all(), "SHELF_REGION")
        xyz = intersect(a.k, pose_a, pixels, q)
        optical = xyz @ pose_b[:, :3].T + pose_b[:, 3]
        target = optical @ b.k.T
        require((target[:, 2] > 0).all() and np.allclose(target[:, :2]/target[:, 2:], transfer(models["plane"], pixels),
                rtol=0, atol=1e-5), "SHELF_DIRECTION")
        predicted = {name: transfer(h, pixels) for name, h in models.items()}
        results.append(dict(id=item["id"], label=item["label"], sourcePx=pixels.tolist(), componentXYZ=xyz.tolist(),
                            targetPx={name: p.tolist() for name, p in predicted.items()},
                            inside={name: bool(((p >= 0) & (p < b.gray.shape[::-1])).all()) for name, p in predicted.items()},
                            spreadPx=stats(np.linalg.norm(predicted["plane"]-predicted["appearance"], axis=1)),
                            placement=None, sku=None, shelfOnHand=None, availability="UNKNOWN"))
    return results
