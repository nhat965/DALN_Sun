"""Optional single-camera refinement for an uncalibrated photo walk.

The first pose fixes orientation and origin. The length of the first baseline
sets the relative unit. The second rotation and baseline direction can change.
No pixel from a withheld midpoint or physical dimension enters this optimizer.
"""
from __future__ import annotations

from dataclasses import replace
import json
import numpy as np

from .capture import PROTOCOL, digest, require
from .walk_bundle import increment, loss, project, measurements, step

PIN = "8375b37fe5bcf368eb4651e6c295e9fcdfd133f29bec8053226a65b091f03dde"


def policy():
    raw = PROTOCOL.with_name("spatial-walk-focus-v1.json").read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN, "WALK_FOCUS_PLAN")
    return json.loads(raw)


def scale_k(k, log_factor):
    out = k.copy()
    out[0, 0] *= np.exp(log_factor)
    out[1, 1] *= np.exp(log_factor)
    return out


def update(poses, dc):
    """Left camera increments with projection onto the seed-translation sphere."""
    trial = poses.copy()
    for row, (key, delta) in enumerate(zip(list(poses)[1:], dc, strict=True)):
        if not row:
            t = poses[key][:, 3]
            delta = delta.copy()
            delta[3:] -= t * (t @ delta[3:] / (t @ t))
        value = increment(poses[key], delta)
        if not row:
            value[:, 3] *= np.linalg.norm(t) / np.linalg.norm(value[:, 3])
        trial[key] = value
    return trial


def refine_focus(views, features, initial, cloud, indices, *, focal):
    rules = policy()
    cfg, model = rules["adjustment"], rules["alternatives"][1]
    keys = list(initial)
    count = len(keys)
    require(2 <= count <= cfg["maxViews"] and 0 < len(cloud) <= 1500 and
            np.allclose(initial[keys[0]], np.eye(3, 4)) and np.isclose(np.linalg.norm(initial[keys[1]][:, 3]), 1.),
            "FOCUS_GAUGE")
    k = views[0].k
    require(not focal or all(v.gray.shape == views[0].gray.shape and v.intrinsic_source == "ESTIMATED_INTRINSICS"
                            and np.array_equal(v.k, k) and v.reference_e is None for v in views), "SHARED_LENS_REQUIRED")
    base_meta = dict(optimizer="SCHUR_SPHERE_FOCAL" if focal else "SCHUR_SPHERE", protocolLF=PIN,
                     initialFocalPx=float(k[0, 0]), selectedFocalPx=float(k[0, 0]), fixedSeed=False,
                     firstCameraFixed=True, baselineNormFixed=True, physicalAccuracy=None)
    if count < cfg["minViews"] or len(cloud) < cfg["minPoints"] or (
            np.bincount(list(indices.values()), minlength=len(cloud)) >= 3).sum() < cfg["minThreeView"]:
        return views, initial, cloud, dict(**base_meta, status="NOT_RUN", reason="INSUFFICIENT_MULTIVIEW_SUPPORT")
    batches = measurements(views, features, initial, cloud, indices)
    prior = 1. / model["priorSigma"]**2
    low, high = np.log([model["minFactor"], model["maxFactor"]])

    def objective(poses, xyz, log_f):
        errors = []
        for cam, (ids, uv, lens) in batches.items():
            estimate = project(xyz[ids], poses[cam], scale_k(lens, log_f))
            if estimate is None:
                return np.inf, np.inf
            errors.append(estimate-uv)
        residual = np.concatenate(errors)
        return loss(residual) + .5*prior*log_f**2, float(np.linalg.norm(residual))

    poses, points, log_f = initial, cloud, 0.
    cost, l2 = before, base = objective(poses, points, log_f)
    require(np.isfinite(cost), "FOCUS_INVALID_SEED")
    damping, converged, accepted = 1.e-3, False, 0
    for iteration in range(cfg["maxIterations"]):
        scaled = {i: (p, xy, scale_k(lens, log_f)) for i, (p, xy, lens) in batches.items()}
        try:
            dc, dp, df = step(scaled, poses, points, damping, sphere=True, lens=(log_f, prior) if focal else None)
        except np.linalg.LinAlgError:
            break
        if not (np.isfinite(dc).all() and np.isfinite(dp).all() and np.isfinite(df)):
            break
        trial, xyz = update(poses, dc), points+dp
        proposed = float(np.clip(log_f+df, low, high))
        energy, norm = objective(trial, xyz, proposed)
        if energy < cost:
            converged = cost-energy <= cfg["relativeCostTolerance"]*max(1., cost)
            poses, points, log_f = trial, xyz, proposed
            cost, l2 = energy, norm
            accepted += 1
            damping = max(1.e-10, damping/3.)
            if converged:
                break
        else:
            damping *= 10
            if damping > 1.e8:
                break
    if not converged:
        reason = "NOT_CONVERGED"
    elif log_f <= low+1.e-6 or log_f >= high-1.e-6:
        reason = "FOCAL_LIMIT"
    elif not (l2 < base and cost < before):
        reason = "RESIDUAL_NOT_IMPROVED"
    else:
        reason = None
    selected = log_f if not reason else 0.
    metadata = {**base_meta, "status": "RETAINED_ORIGINAL" if reason else "REFINED", "reason": reason,
                "evaluations": iteration+1, "accepted": accepted, "converged": converged,
                "initialL2": base, "finalL2": l2, "initialCost": before, "finalCost": cost,
                "trialFocalPx": float(k[0, 0]*np.exp(log_f)), "selectedFocalPx": float(k[0, 0]*np.exp(selected))}
    if reason:
        return views, initial, cloud, metadata
    require(np.isclose(np.linalg.norm(poses[keys[1]][:, 3]), 1.), "FOCUS_SCALE_CHANGED")
    updated = [replace(v, k=scale_k(v.k, selected)) for v in views] if focal else views
    return updated, poses, points, metadata
