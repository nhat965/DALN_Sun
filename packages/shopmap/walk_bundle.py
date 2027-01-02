"""Robust fixed-seed bundle adjustment for local image walks.

Each landmark has a 3x3 normal block. Eliminate those blocks before solving
the small camera system. No weight, survey, scale or reference pose is used.
"""
from __future__ import annotations

import cv2
import numpy as np
from scipy.sparse import bsr_matrix

from .capture import require


def increment(pose, delta):
    # Local left rotation in the optical frame, then local translation.
    e = cv2.Rodrigues(np.asarray(delta[:3], dtype=np.float64))[0] @ pose
    e[:, 3] += delta[3:]
    return e


def project(points, pose, k, *, derivatives=False):
    optical = points @ pose[:, :3].T + pose[:, 3]
    if not (np.isfinite(optical).all() and np.all(optical[:, 2] > 1e-8)):
        return None
    xyz = optical @ k.T
    uv = xyz[:, :2]/xyz[:, 2:]
    if not derivatives:
        return uv
    jac = (k[None, :2, :] - uv[:, :, None]*k[2, :])/xyz[:, 2:, None]
    return uv, jac @ pose[:, :3], np.concatenate((np.cross(optical[:, None, :], jac), jac), axis=2)


def loss(residual):
    norm = np.linalg.norm(residual, axis=1)
    return float(np.where(norm <= 1., .5*norm**2, norm-.5).sum())


def step(batches, poses, points, damping, *, sphere=False, lens=None):
    """Schur complement of a damped positive-definite weighted least-squares step."""
    require(lens is None or sphere, "FOCAL_WITHOUT_GAUGE")
    fixed = 1 if sphere else 2
    n, m = len(poses)-fixed, len(points)
    camera = np.zeros((n*6, n*6))
    xyz = np.zeros((m, 3, 3))
    gc, gp = np.zeros(n*6), np.zeros((m, 3))
    pointers, columns, blocks = [0], [], []
    if lens:
        # One extra row for the shared log focal length and its weak prior.
        log_f, ff = lens
        gf = log_f*ff
        cf, pf = np.zeros(n*6), np.zeros((m, 3))
    for i, (key, (ids, observed, k)) in enumerate(batches.items()):
        uv, jp, jc = project(points[ids], poses[key], k, derivatives=True)
        residual = uv-observed
        w = 1/np.maximum(1., np.linalg.norm(residual, axis=1))
        weighted = jp.transpose(0, 2, 1)*w[:, None, None]
        xyz[ids] += weighted @ jp
        gp[ids] += np.einsum("ijk,ik->ij", weighted, residual)
        if lens:
            jf = uv-k[:2, 2]
            pf[ids] += np.einsum("ijk,ik->ij", weighted, jf)
            ff += (w[:, None]*jf**2).sum()
            gf += (w[:, None]*jf*residual).sum()
        if i < fixed:
            continue
        if sphere and i == 1:
            # Only the component tangent to the baseline sphere can move.
            t = poses[key][:, 3]
            jc[:, :, 3:] = jc[:, :, 3:] @ (np.eye(3)-np.outer(t, t)/(t @ t))
        slot = slice((i-fixed)*6, (i-fixed+1)*6)
        j = jc.reshape(-1, 6)
        weighted = jc.transpose(0, 2, 1)*w[:, None, None]
        camera[slot, slot] = j.T @ (jc*w[:, None, None]).reshape(-1, 6)
        gc[slot] = j.T @ (residual*w[:, None]).ravel()
        if lens:
            cf[slot] = j.T @ (w[:, None]*jf).ravel()
        columns.append(ids)
        blocks.append(weighted @ jp)
        pointers.append(pointers[-1]+len(ids))
    diag = np.arange(3)
    xyz[:, diag, diag] += damping*np.maximum(1.e-8, xyz[:, diag, diag])
    camera += np.diag(damping*np.maximum(1.e-8, np.diag(camera)))
    inv = np.linalg.inv(xyz)
    data, indices = np.concatenate(blocks), np.concatenate(columns)
    width = (6*n, 3*m)
    cross = bsr_matrix((data, indices, pointers), shape=width)
    reduced = bsr_matrix((data @ inv[indices], indices, pointers), shape=width)
    schur = camera - (reduced @ cross.T).toarray()
    rhs = reduced @ gp.ravel()-gc
    df = 0.
    if lens:
        fp = np.einsum("ijk,ik->ij", inv, pf).ravel()
        column = cf-reduced @ pf.ravel()
        corner = ff*(1+damping)-fp @ pf.ravel()
        system = np.block([[schur, column[:, None]], [column[None, :], np.array([[corner]])]])
        delta = np.linalg.solve(system, np.r_[rhs, fp @ gp.ravel()-gf])
        dc, df = delta[:-1], float(delta[-1])
        gp += df*pf
    else:
        dc = np.linalg.solve(schur, rhs)
    dp = -np.einsum("ijk,ik->ij", inv, gp+(cross.T @ dc).reshape(m, 3))
    if sphere:
        return dc.reshape(n, 6), dp, df
    return dc.reshape(n, 6), dp


def measurements(views, features, initial, cloud, indices):
    batches = {}
    for cam in initial:
        pairs = [(p, key) for (i, key), p in indices.items() if cam == i]
        ids, keys = np.asarray(sorted(pairs)).T
        require(len(np.unique(ids)) == len(ids) and ids[0] >= 0 and ids[-1] < len(cloud), "TRACK_CONFLICT")
        batches[cam] = ids, features[cam].xy[keys], views[cam].k
    require(sum(len(ids) for ids, _, _ in batches.values()) == len(indices), "WALK_BUNDLE_SCOPE")
    return batches


def refine(views, features, initial, cloud, indices):
    require(2 <= len(initial) <= 20 and 0 < len(cloud) <= 1500, "WALK_BUNDLE_SIZE")
    if len(initial) == 2 or len(cloud) < 12:
        return initial, cloud, dict(status="NOT_RUN", reason="NEED_THIRD_VIEW_AND_12_POINTS")
    batches = measurements(views, features, initial, cloud, indices)

    def objective(poses, xyz):
        errors = []
        for cam, (ids, observed, k) in batches.items():
            uv = project(xyz[ids], poses[cam], k)
            if uv is None:
                return np.inf, np.inf
            errors.append(uv-observed)
        err = np.concatenate(errors)
        return loss(err), float(np.linalg.norm(err))

    poses, points = initial, cloud
    cost, l2 = before, base = objective(poses, points)
    require(np.isfinite(cost), "WALK_INVALID_SEED")
    damping = 1.e-3
    converged = False
    accepted = 0
    for iteration in range(32):
        try:
            dc, dp = step(batches, poses, points, damping)
        except np.linalg.LinAlgError:
            break
        if not (np.isfinite(dc).all() and np.isfinite(dp).all()):
            break
        trial = poses.copy()
        for cam, delta in zip(list(poses)[2:], dc, strict=True):
            trial[cam] = increment(poses[cam], delta)
        candidate = points+dp
        energy, new_l2 = objective(trial, candidate)
        if energy < cost:
            converged = cost-energy <= 1.e-7*max(1., cost)
            poses, points, cost, l2 = trial, candidate, energy, new_l2
            accepted += 1
            damping = max(1.e-10, damping/3.)
            if converged:
                break
        else:
            damping *= 10
            if damping > 1.e8:
                break
    take = converged and l2 < base and cost < before
    meta = dict(status="REFINED" if take else "RETAINED_ORIGINAL", optimizer="DAMPED_SCHUR_HUBER",
                evaluations=iteration+1, accepted=accepted, converged=converged, fixedSeed=True,
                initialL2=base, finalL2=l2, initialCost=before, finalCost=cost)
    return (poses, points, meta) if take else (initial, cloud, meta)
