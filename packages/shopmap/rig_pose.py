"""Relative optical edges from stereo depth and 2D correspondences, without a global pose prior."""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from scipy.spatial import cKDTree

from .capture import require, stats
from .multiview import hull_fraction, pose_difference, solve_pair, triangulate


@dataclass
class Link:
    i: int
    j: int
    pose: np.ndarray
    support: int
    median: float
    xy: np.ndarray
    points: np.ndarray


def homogeneous(e):
    return np.vstack((e, [0, 0, 0, 1]))


def relative(a, b):
    return (homogeneous(b) @ np.linalg.inv(homogeneous(a)))[:3]


def stereo_support(views, evidence, config):
    """Precompute per-eye optical depth lookup, undoing the dataset display transform."""
    trees = []
    for v, e in zip(views, evidence, strict=True):
        require((v.image_id, v.camera_id, v.scope) == (e.image_id, e.camera_id, e.scope)
                and v.camera_id == views[0].camera_id and np.array_equal(v.k, views[0].k), "DEPTH_SCOPE")
        z = e.world @ v.reference_e[2, :3] + v.reference_e[2, 3]
        if len(z) >= 3:
            trees.append((cKDTree(e.pixels), z))

    def depths(xy):
        by_frame = np.full((len(trees), len(xy)), np.nan)
        for i, (tree, z) in enumerate(trees):
            dist, indices = tree.query(xy, k=3)
            good = dist[:, -1] <= config["depthSupportRadiusPx"]
            by_frame[i, good] = np.median(z[indices[good]], axis=1)
        valid = np.isfinite(by_frame).sum(axis=0) >= config["minDepthFrames"]
        d = np.full(len(xy), np.nan)
        if valid.any():
            samples = by_frame[:, valid]
            median = np.nanmedian(samples, axis=0)
            # A moving occluder can produce support at several, mutually inconsistent depths.
            spread = np.nanmedian(np.abs(samples-median), axis=0)
            d[valid] = np.where(spread <= config["maxTemporalRelativeMAD"]*median, median, np.nan)
        return d
    return depths


def points_at(view, x, depth):
    ray = np.c_[x, np.ones(len(x))] @ np.linalg.inv(view.k).T
    return depth[:, None]*ray


def pnp(src, dst, x, y, z, cfg):
    valid = np.isfinite(z) & (z > 0)
    if np.count_nonzero(valid) < cfg["minScaleSamples"]:
        return None
    cloud = points_at(src, x[valid], z[valid])
    uv = np.ascontiguousarray(y[valid])
    try:
        ok, r, t, ids = cv2.solvePnPRansac(cloud, uv, dst.k, None, iterationsCount=3000,
                                            reprojectionError=cfg["maxReprojectionPx"], confidence=.999,
                                            flags=cv2.SOLVEPNP_EPNP)
        if not ok or ids is None or len(ids) < cfg["minScaleSamples"]:
            return None
        r, t = cv2.solvePnPRefineLM(cloud[ids.ravel()], uv[ids.ravel()], dst.k, None, r, t)
        e = np.column_stack([cv2.Rodrigues(r)[0], t])
        if np.isfinite(e).all() and np.linalg.norm(e[:, 3]) > 1e-6:
            return e
    except cv2.error:
        return None
    return None


def ratios(p, transform, z1, z2, valid):
    """One vote per correspondence, even if both sensors yield a depth."""
    a, b = p[:, 2], p @ transform[2, :3]+transform[2, 3]
    eligible = valid & (a > 1e-8) & (b > 1e-8) & (np.isfinite(z1) | np.isfinite(z2))
    values = np.nanmedian(np.stack([z1[eligible]/a[eligible], z2[eligible]/b[eligible]]), axis=0)
    return values


def estimate(first, pair, xy, lookups, cfg, parent):
    i, j = pair
    a, b = first[i], first[j]
    x, y = np.ascontiguousarray(xy[:, :2]), np.ascontiguousarray(xy[:, 2:])
    report = dict(cameras=[a.camera_id, b.camera_id], matches=len(x), status="FEW_MATCHES", options=[])
    if len(x) < cfg["minDistinctInliers"]:
        return report, None
    z1, z2 = lookups[i](x), lookups[j](y)
    report["depthAvailable"] = [int(np.isfinite(z).sum()) for z in (z1, z2)]
    cv2.setRNGSeed(cfg["seed"]+100*i+j)
    hypotheses = {}
    try:
        info, base, valid, status = solve_pair(a, b, x, y, parent)
    except cv2.error:
        status = "NUMERICAL_FAILURE"
    report["essential"] = status
    if status == "CANDIDATE":
        pts, front, err, parallax = triangulate(a, b, np.eye(3, 4), base, x, y)
        scales = ratios(pts, base, z1, z2, valid)
        report["essentialDepthScales"] = stats(scales)
        if len(scales) >= cfg["minScaleSamples"]:
            base[:, 3] *= np.median(scales)
            hypotheses["ESSENTIAL_STEREO"] = base
    forward = pnp(a, b, x, y, z1, cfg)
    reverse = pnp(b, a, y, x, z2, cfg)
    if forward is not None:
        hypotheses["PNP_FORWARD"] = forward
    if reverse is not None:
        hypotheses["PNP_REVERSE"] = np.linalg.inv(homogeneous(reverse))[:3]
    best = None
    report["status"] = "INSUFFICIENT_SUPPORT"
    for name, pose in hypotheses.items():
        pts, front, err, parallax = triangulate(a, b, np.eye(3, 4), pose, x, y)
        ok = front & (err <= cfg["maxReprojectionPx"]) & (parallax >= cfg["minParallaxDeg"])
        # Require measured scale support, not merely triangulation that agrees with its own pose.
        scales = ratios(pts, pose, z1, z2, ok)
        hull = min(hull_fraction(x[ok], a), hull_fraction(y[ok], b))
        tolerance = cfg["depthRatioTolerance"]
        record = dict(method=name, positive=int(front.sum()), usable=int(ok.sum()), hull=hull,
                      reprojectionPx=stats(err[ok]), observedToPredictedDepthRatio=stats(scales),
                      depthAgreement=int((abs(scales-1) <= tolerance).sum()))
        record["accepted"] = (record["usable"] >= cfg["minDistinctInliers"] and hull >= cfg["minHullFraction"]
                              and record["depthAgreement"] >= cfg["minScaleSamples"]
                              and abs(record["observedToPredictedDepthRatio"]["p50"]-1) <= tolerance)
        report["options"].append(record)
        if not record["accepted"]:
            continue
        rank = (record["depthAgreement"], record["usable"], -record["reprojectionPx"]["p50"])
        if not best or rank > best[0]:
            best = rank, Link(i, j, pose, int(ok.sum()), record["reprojectionPx"]["p50"], xy[ok], pts[ok])
            report.update(selected=name, status="STEREO_CANDIDATE")
    return report, best[1] if best else None


def forest(size, links):
    """Return transforms from each separate component root to member cameras."""
    require(0 < size <= 32 and all(0 <= e.i < e.j < size for e in links), "GRAPH_SIZE")
    remaining = set(range(size))
    components = []
    ranked = sorted(links, key=lambda e: (-e.support, e.median, e.i, e.j))
    while remaining:
        anchor = min(remaining, key=lambda i: (-sum(e.support for e in links if i in (e.i, e.j)), i))
        poses = {anchor: np.eye(3, 4)}
        remaining.remove(anchor)
        tree = []
        while remaining:
            edge = next((e for e in ranked if (e.i in poses) != (e.j in poses)), None)
            if edge is None:
                break
            i, j = edge.i, edge.j
            h = homogeneous(edge.pose)
            if j in poses:
                i, j, h = j, i, np.linalg.inv(h)
            poses[j] = (h @ homogeneous(poses[i]))[:3]
            remaining.remove(j)
            tree.append((edge.i, edge.j))
        loops = []
        for e in ranked:
            if e.i in poses and e.j in poses and (e.i, e.j) not in tree:
                route = relative(poses[e.i], poses[e.j])
                if np.linalg.norm(route[:, 3]) < 1e-8:
                    loops.append(dict(pair=[e.i, e.j], status="DEGENERATE_LOOP"))
                else:
                    loops.append(dict(pair=[e.i, e.j], status="DIAGNOSTIC",
                                      scaleRatio=float(np.linalg.norm(route[:, 3])/np.linalg.norm(e.pose[:, 3])),
                                      **pose_difference(e.pose, route)))
        components.append((poses, tree, loops))
    return sorted(components, key=lambda c: -len(c[0]))
