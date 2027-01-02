"""Tentative support plane for an explicitly upright local capture. No floor polygon or free-space fill."""
from __future__ import annotations

import numpy as np

from .capture import require, stats
from .review_export import revision


def candidate(poses, xyz, indices, cfg, frame, *, robust=True):
    ids = list(poses)
    observations = np.bincount(list(indices.values()), minlength=len(xyz))
    require(len(observations) == len(xyz) and (observations >= 2).all() and np.isfinite(xyz).all(), "WALK_CLOUD")
    evidence = np.flatnonzero(observations >= 3)
    record = dict(status="UNAVAILABLE", reason=None, sourceFrame=frame, sourceMode="reconstructed",
                  supportCandidates=len(evidence), assumption="UPRIGHT_APPROXIMATELY_LEVEL_CAMERA",
                  scaleVerified=False, evidenceStatus="MAP_ONLY", measurementUnit="model_unit",
                  boundary=None, walkableAreas=None)

    def fail(reason):
        return {**record, "reason": reason}

    if len(poses) < cfg["minCameras"] or len(evidence) < cfg["minPoints"]:
        return fail("INSUFFICIENT_MULTI_VIEW_SUPPORT")
    cameras = np.array([-p[:, :3].T @ p[:, 3] for p in poses.values()])
    up = -np.mean([p[1, :3] for p in poses.values()], axis=0)
    alignment = float(np.linalg.norm(up))
    record["upAgreement"] = alignment
    if alignment < cfg["minAlignment"]:
        return fail("INCONSISTENT_UP")
    up /= alignment
    points = xyz[evidence]
    distance = float(np.median(np.linalg.norm(points-np.median(cameras, axis=0), axis=1)))
    if not np.isfinite(distance) or distance <= 1.e-8:
        return fail("DEGENERATE_RANGE")
    band = cfg["depthBandFraction"]*distance
    record.update(medianRange=distance, band=band)
    rng = np.random.default_rng(cfg["seed"])
    sample = points[rng.integers(len(points), size=(cfg["iterations"], 3))]
    a, b = (sample[:, j]-sample[:, 0] for j in (1, 2))
    normals = np.cross(a, b)
    size = np.linalg.norm(normals, axis=1)
    normals /= np.maximum(size[:, None], 1.e-12)
    normals *= np.sign(normals @ up)[:, None]
    offsets = -np.einsum("ij,ij->i", sample[:, 0], normals)
    limit = np.cos(np.deg2rad(cfg["tiltLimitDeg"]))

    def eligible(normal, offset):
        return normal @ up >= limit and np.min(cameras @ normal+offset) > cfg["minHeightOverRange"]*distance

    best = None
    for normal, offset in zip(normals, offsets, strict=True):
        if not eligible(normal, offset):
            continue
        h = points @ normal+offset
        support = np.abs(h) <= band
        if support.sum() < cfg["minPoints"] or (h < -band).mean() > cfg["maxBelowFraction"]:
            continue
        score = int(support.sum()), -float(np.median(np.abs(h[support])))
        if best is None or score > best[0]:
            best = score, support, normal, offset
    if best is None:
        return fail("NO_SUPPORT_PLANE")
    _, support, n, d = best
    for _ in range(8 if robust else 4):
        if support.sum() < cfg["minPoints"]:
            return fail("INSUFFICIENT_INLIERS")
        inliers = points[support]
        weights = None
        if robust:
            # Tukey weights. A large, tight core should dominate sparse points
            # that happen to be inside the original RANSAC distance band.
            error = inliers @ n+d
            residual = error-np.median(error)
            scale = max(1.e-6*distance, 1.4826*np.median(np.abs(residual)))
            weights = np.maximum(0., 1.-(residual/(4.685*scale))**2)**2
            if (weights > 0).sum() < cfg["minPoints"]:
                return fail("INSUFFICIENT_ROBUST_SUPPORT")
        values, axes = np.linalg.eigh(np.cov(inliers.T, aweights=weights))
        if values[1] < (cfg["minSecondSpreadOverRange"]*distance)**2:
            return fail("INSUFFICIENT_SPREAD")
        n = axes[:, 0]*np.sign(axes[:, 0] @ up)
        d = -float(np.median(inliers @ n))
        if not eligible(n, d):
            return fail("UNSTABLE_PLANE")
        h = points @ n+d
        support = np.abs(h) <= band
    selected = evidence[support]
    chosen = set(selected.tolist())
    seen = {i for (i, _), p in indices.items() if p in chosen}
    if len(seen) < cfg["minCameras"] or len(chosen) < cfg["minPoints"] or (h < -band).mean() > cfg["maxBelowFraction"]:
        return fail("INSUFFICIENT_FINAL_SUPPORT")
    origin = cameras[0]-(cameras[0] @ n+d)*n
    right = poses[ids[0]][0, :3]
    x = right-(right @ n)*n
    if np.linalg.norm(x) < 1.e-6:
        return fail("NO_HORIZONTAL_AXIS")
    x /= np.linalg.norm(x)
    basis = np.vstack((x, np.cross(n, x), n))
    transform = np.column_stack((basis, -basis @ origin))
    plane_frame = "support:"+revision([frame, transform.tolist(), cfg])
    return {**record, "status": "SUPPORT_CANDIDATE", "coordinateFrame": plane_frame,
            "estimator": "RANSAC_TUKEY_TLS" if robust else "RANSAC_TLS",
            "sourceToSupport": transform.tolist(), "normal": n.tolist(), "offset": d,
            "supportIndices": selected.tolist(), "cameras": len(seen), "belowFraction": float((h < -band).mean()),
            "residual": stats(np.abs(h[support])), "cameraHeight": stats(cameras @ n+d),
            "warning": "MAY_BE_FURNITURE_OR_OTHER_SURFACE"}
