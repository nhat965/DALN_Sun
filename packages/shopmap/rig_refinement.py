"""Robust local pose optimization using stereo transfer and calibrated epipolar residuals."""
from __future__ import annotations

from itertools import combinations, product

import cv2
import numpy as np
from scipy.optimize import least_squares

from .capture import stats, require
from .multiview import triangulate, pose_difference
from .rig_matching import affine_bank, unique_votes, votes
from .rig_pose import points_at, relative
from .sparse_sfm import reproject


def training_matches(first, stable, cfg, *, only=None):
    views = stable if only is not None else first
    bank = [list(affine_bank(v, cfg)) for v in views]
    matches = {}
    for i, j in combinations(range(len(views)), 2):
        if only is not None and i not in only and j not in only:
            continue
        raw = [m for a, b in product(bank[i], bank[j]) for m in votes(a, b, cfg["ratio"])]
        matches[i, j] = unique_votes(raw, cfg["minControlSeparationPx"])
    return matches


def sampson(a, b, k1, k2, pose):
    x, y, z = pose[:, 3]
    skew = np.array([[0., -z, y], [z, 0., -x], [-y, x, 0.]])
    F = k2.T @ skew @ pose[:, :3] @ k1
    left = np.c_[b, np.ones(len(b))] @ F
    right = np.c_[a, np.ones(len(a))] @ F.T
    diff = (right[:, :2]*b).sum(axis=1)+right[:, 2]
    denom = (left[:, :2]**2+right[:, :2]**2).sum(axis=1)
    return diff/np.maximum(1e-10, np.sqrt(denom))


def fit_component(first, init, edges, lookups, cfg):
    """Preserve the anchor and graph connectivity. No observation from withheld times."""
    if len(init) < 3:
        return init, dict(status="NOT_RUN", reason="INSUFFICIENT_CAMERAS")
    root, *others = list(init)
    k_inv = [np.linalg.inv(v.k) for v in first]
    pairs = []
    for edge in edges:
        i, j = edge.i, edge.j
        if i not in init or j not in init:
            continue
        ax = edge.xy[:cfg["controlCapPerEdge"], :2]
        bx = edge.xy[:cfg["controlCapPerEdge"], 2:]
        depth = []
        for src, dst, a, b in [(i, j, ax, bx), (j, i, bx, ax)]:
            z = lookups[src](a)
            valid = np.isfinite(z)
            if valid.any():
                depth.append((src, dst, points_at(first[src], a[valid], z[valid]), b[valid]))
        pairs.append((i, j, np.linalg.norm(edge.pose[:, 3]), ax, bx, depth))
    require(len(pairs) >= len(others), "DISCONNECTED_COMPONENT")
    v = np.concatenate([np.r_[cv2.Rodrigues(init[i][:, :3])[0].ravel(), init[i][:, 3]] for i in others])

    def unpack(params):
        matrices = {root: init[root]}
        for cam, row in zip(others, params.reshape(-1, 6), strict=True):
            matrices[cam] = np.column_stack([cv2.Rodrigues(row[:3])[0], row[3:]])
        return matrices

    def cost(params):
        poses = unpack(params)
        output = []
        for i, j, scale, x, y, support in pairs:
            e = relative(poses[i], poses[j])
            epi = sampson(x, y, k_inv[i], k_inv[j], e)
            output.append(epi)
            baseline = np.linalg.norm(e[:, 3])
            output.append([(baseline/scale-1.)/cfg["relativeScaleSigma"]])
            for a, b, xyz, xy in support:
                T = e if a == i else relative(poses[a], poses[b])
                projection, front = reproject(xyz, first[b].k, T)
                residual = np.where(front[:, None], projection-xy, 1e3)
                output.append(cfg["depthWeight"]*residual.ravel())
        return np.concatenate(output)

    f_scale = cfg["lossScalePx"]
    initial = cost(v)
    before = np.sum(f_scale*f_scale*(np.sqrt(1.+(initial/f_scale)**2)-1.))
    result = least_squares(cost, v, loss=cfg["loss"], f_scale=f_scale, max_nfev=cfg["maxEvaluations"])
    poses = unpack(result.x)
    valid = np.isfinite(result.cost) and result.cost < before and all(
        np.linalg.norm(relative(poses[i], poses[j])[:, 3]) > 1e-6 for i, j in combinations(poses, 2))
    return poses if valid else init, dict(status="REFINED" if valid else "RETAINED_ORIGINAL",
        robustCostBefore=float(before), robustCostAfter=float(result.cost), evaluations=result.nfev,
        converged=bool(result.success), fitPairs=len(pairs), matchedPoints=sum(len(p[3]) for p in pairs),
        depthControls=sum(len(x[2]) for p in pairs for x in p[-1]))


def diagnostics(first, poses, edges, parent):
    out, samples = [], []
    for e in edges:
        i, j = e.i, e.j
        if i not in poses or j not in poses:
            continue
        p = relative(poses[i], poses[j])
        xyz, front, err, deg = triangulate(first[i], first[j], poses[i], poses[j],
                                            np.ascontiguousarray(e.xy[:, :2]), np.ascontiguousarray(e.xy[:, 2:]))
        ok = front & (err <= parent["maxReprojectionPx"]) & (deg >= parent["minParallaxDeg"])
        samples.extend(xyz[ok].tolist())
        out.append(dict(pair=[first[i].camera_id, first[j].camera_id], matches=len(xyz), accepted=int(ok.sum()),
                        projectionPx=stats(err[front]), projectionAcceptedPx=stats(err[ok]),
                        scaleRatio=float(np.linalg.norm(p[:, 3])/np.linalg.norm(e.pose[:, 3])),
                        **pose_difference(e.pose, p)))
    return out, samples
