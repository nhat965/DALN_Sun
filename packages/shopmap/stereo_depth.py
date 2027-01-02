"""Dataset-local stereo evidence. Rectified disparity sign follows the actual eye transform."""
from __future__ import annotations

from dataclasses import dataclass
from time import perf_counter

import cv2
import numpy as np

from .capture import require, stats


@dataclass(frozen=True)
class DepthEvidence:
    scope: str
    image_id: str
    camera_id: str
    world: np.ndarray
    pixels: np.ndarray
    metrics: dict
    world_to_camera: np.ndarray

    def __post_init__(self):
        e = np.array(self.world_to_camera, dtype=np.float64, copy=True)
        require(e.shape == (3, 4) and np.isfinite(e).all() and
                np.allclose(e[:, :3].T @ e[:, :3], np.eye(3), atol=1e-8, rtol=0)
                and abs(np.linalg.det(e[:, :3])-1) <= 1e-8, "DEPTH_POSE")
        require(self.world.shape == (len(self.pixels), 3) and self.pixels.shape == (len(self.world), 2)
                and np.isfinite(self.world).all() and np.isfinite(self.pixels).all(), "DEPTH_RASTERS")
        e.setflags(write=False)
        object.__setattr__(self, "world_to_camera", e)

    def matches(self, view):
        return ((self.scope, self.image_id, self.camera_id) == (view.scope, view.image_id, view.camera_id)
                and view.reference_e is not None and
                np.allclose(self.world_to_camera, view.reference_e, atol=1e-9, rtol=0))


def stereo_maps(rig):
    size = rig.pairs[0][0].shape[::-1]
    from_eye0 = np.linalg.inv(rig.eye1_to_eye0)
    r0, r1, p0, p1, q, _, _ = cv2.stereoRectify(
        rig.k, None, rig.k, None, size, from_eye0[:3, :3], from_eye0[:3, 3],
        flags=cv2.CALIB_ZERO_DISPARITY, alpha=0)
    require(abs(p1[0, 3]) > 1e-6 and abs(p1[1, 3]) < 1e-6, "HORIZONTAL_STEREO_REQUIRED")
    rect_maps = [cv2.initUndistortRectifyMap(rig.k, None, r, p, size, cv2.CV_32FC1)
                 for r, p in [(r0, p0), (r1, p1)]]
    masks = [cv2.remap(m.astype(np.uint8), *mapping, cv2.INTER_NEAREST)
             for m, mapping in zip(rig.masks, rect_maps, strict=True)]
    to_world = rig.eye0_to_world.copy()
    to_world[:3, :3] = rig.eye0_to_world[:3, :3] @ r0.T
    return rect_maps, masks, int(-np.sign(p1[0, 3])), q, to_world


def matcher(cfg, sign):
    count, block = cfg["disparities"], cfg["blockSize"]
    return cv2.StereoSGBM_create(minDisparity=0 if sign > 0 else 1-count, numDisparities=count, blockSize=block,
                                P1=8*block**2, P2=32*block**2, disp12MaxDiff=1, preFilterCap=31,
                                uniquenessRatio=10, speckleWindowSize=75, speckleRange=2,
                                mode=cv2.STEREO_SGBM_MODE_SGBM_3WAY)


def measure_depth(rig, cfg):
    rect_maps, masks, sign, q, transform = stereo_maps(rig)
    left, right = matcher(cfg, sign), matcher(cfg, -sign)
    h, w = masks[0].shape
    y, x = np.indices((h, w))
    eroder = np.ones((cfg["blockSize"], cfg["blockSize"]), np.uint8)
    mask_a, mask_b = [cv2.erode(mask, eroder) > 0 for mask in masks]
    for key, pair in zip(rig.capture_ids, rig.pairs, strict=True):
        start = perf_counter()
        a, b = [cv2.remap(raw, *m, cv2.INTER_LINEAR) for raw, m in zip(pair, rect_maps, strict=True)]
        dl = left.compute(a, b).astype(np.float32)/16
        dr = right.compute(b, a).astype(np.float32)/16
        u = np.rint(x-dl).astype(int)
        uc = u.clip(0, w-1)
        valid = (mask_a & (u >= 0) & (u < w) & mask_b[y, uc] & (sign*dl >= cfg["disparityMin"])
                 & (sign*dl < cfg["disparities"]) & (-sign*dr[y, uc] >= cfg["disparityMin"])
                 & (-sign*dr[y, uc] < cfg["disparities"]))
        consistency = np.abs(dl+dr[y, uc])
        keep = valid & (consistency <= cfg["leftRightTolerance"])
        optical = cv2.reprojectImageTo3D(dl, q)
        keep &= np.isfinite(optical).all(axis=2) & (optical[:, :, 2] >= cfg["depthRange"][0]) & (
            optical[:, :, 2] <= cfg["depthRange"][1])
        world = optical[keep] @ transform[:3, :3].T + transform[:3, 3]
        pixels = np.column_stack([m[keep] for m in rect_maps[0]])
        metrics = dict(cameraId=rig.camera_id, imageId=key, supportPixels=int(mask_a.sum()),
                       candidatePixels=int(valid.sum()), consistentPixels=len(world), disparitySign=sign,
                       leftRightResidualPx=stats(consistency[keep]), depthMs=(perf_counter()-start)*1000)
        yield DepthEvidence(rig.scope, key, rig.camera_id, world.astype(np.float32), pixels, metrics,
                            np.linalg.inv(rig.eye0_to_world)[:3])


def plane_ransac(points, *, band, max_tilt=15, seed=37, limit=6000):
    """Constrained proposal on a bounded sample followed by robust total least squares."""
    if len(points) < 180:
        return None
    threshold = np.cos(np.deg2rad(max_tilt))
    rng = np.random.default_rng(seed)
    subset = np.asarray(points, dtype=np.float64)
    if len(subset) > limit:
        subset = subset[rng.choice(len(subset), size=limit, replace=False)]
    triplets = subset[rng.integers(0, len(subset), (400, 3))]
    delta = triplets[:, 1:] - triplets[:, :1]
    normals = np.cross(delta[:, 0], delta[:, 1])
    norm = np.linalg.norm(normals, axis=1)
    valid = (norm > 1e-7) & (np.abs(normals[:, 2]) >= threshold*norm)
    if not valid.any():
        return None
    n = normals[valid]/norm[valid, None]
    n *= np.sign(n[:, 2:3])
    offsets = -np.sum(triplets[valid, 0]*n, axis=1)
    best = None
    for i in range(0, len(n), 32):
        # Avoid launching a BLAS pool for a sequence of tiny products.
        residual = np.abs(np.einsum("ij,kj->ik", subset, n[i:i+32])+offsets[i:i+32])
        counts = np.sum(residual < band, axis=0)
        winner = int(np.argmax(counts))
        if best is None or counts[winner] > best[0]:
            best = counts[winner], n[i+winner], offsets[i+winner]
    count, normal, d = best
    if count < 90:
        return None
    for _ in range(5):
        dist = np.abs(subset @ normal + d)
        support = subset[dist <= band]
        if len(support) < 90:
            return None
        center = np.median(support, axis=0)
        values, vecs = np.linalg.eigh(np.cov((support-center).T))
        candidate = vecs[:, 0] * np.sign(vecs[2, 0])
        if values[1] < 1e-7:
            return None
        if candidate[2] < threshold:
            break
        normal = candidate
        d = -float(np.median(support @ normal))
    return dict(normal=normal.tolist(), offset=float(d), tiltDeg=float(np.degrees(np.arccos(np.clip(normal[2], -1, 1)))),
                initialFraction=float(count/len(subset)), sampleSize=len(subset), sampleResidual=stats(np.abs(subset @ normal+d)))
