"""Fixed-camera matching. Synthetic warps change descriptor sampling only."""
from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations, product

import cv2
import numpy as np

from .capture import require, validate_sequence


@dataclass(frozen=True)
class Warped:
    family: str
    view_key: tuple
    pixels: np.ndarray
    descriptors: np.ndarray | None


def affine_bank(view, cfg):
    """Rotate, antialias, compress, then express features in original sensor coordinates."""
    h, w = view.gray.shape
    mask = cv2.erode(view.mask.astype(np.uint8), np.ones((7, 7), np.uint8))
    for tilt in cfg["affineTilts"]:
        for angle in range(0, 1 if tilt == 1 else 180, cfg["affineAzimuthStepDeg"]):
            rot = cv2.getRotationMatrix2D((0., 0.), angle, 1.)
            corners = np.array([[0, 0], [w, 0], [0, h], [w, h]]) @ rot[:, :2].T
            rot[:, 2] = -corners.min(axis=0)
            dims = tuple(np.ceil(np.ptp(corners, axis=0)).astype(int))
            gray = cv2.warpAffine(view.gray, rot, dims, flags=cv2.INTER_LINEAR)
            valid = cv2.warpAffine(mask, rot, dims, flags=cv2.INTER_NEAREST)
            if tilt > 1:
                sigma = .8*np.sqrt(tilt**2-1)
                gray = cv2.GaussianBlur(gray, (1, 0), sigmaX=0, sigmaY=sigma)
                new = (dims[0], round(dims[1]/tilt))
                gray = cv2.resize(gray, new, interpolation=cv2.INTER_LINEAR)
                valid = cv2.resize(valid, new, interpolation=cv2.INTER_NEAREST)
                rot[1, 2] += .5
                rot[1] *= new[1]/dims[1]
                rot[1, 2] -= .5
            yield extract(view, "AFFINE", gray, valid, np.vstack((rot, [0., 0., 1.])), cfg)


def plane_bank(view, stable, cfg):
    """Normalize rays to hypothetical mutually orthogonal planes. Use no translation or plane depth.

    Each face direction is a separate descriptor chart. This is a rotation-only
    image homography, not a registration of objects to a floor or a wall.
    """
    require(view.reference_e is not None and view.camera_id == stable.camera_id and
            view.scope == stable.scope and np.array_equal(view.k, stable.k), "PLANE_SCOPE")
    side = cfg["maxImageSide"]
    canonical = np.array([[360., 0., (side-1)/2], [0., 360., (side-1)/2], [0., 0., 1.]])
    world_from_optical = view.reference_e[:, :3].T
    optical = world_from_optical[:, 2]
    for axis in range(3):
        normal = np.eye(3)[axis] * np.sign(optical[axis])
        if normal @ optical < .10:
            continue
        down = np.array([0., -1., 0.]) if axis == 2 else np.array([0., 0., -1.])
        rotation = np.vstack([np.cross(down, normal), down, normal])
        H = canonical @ rotation @ world_from_optical @ np.linalg.inv(view.k)
        # Reject points looking away from this chart and require temporal support.
        y, x = np.indices(view.gray.shape)
        front = (H[2, 0]*x + H[2, 1]*y + H[2, 2]) > 0
        mask = (stable.mask & front).astype(np.uint8)
        gray = cv2.warpPerspective(stable.gray, H, (side, side), flags=cv2.INTER_LINEAR)
        valid = cv2.warpPerspective(mask, H, (side, side), flags=cv2.INTER_NEAREST)
        yield extract(view, f"PLANE_{axis}_{int(normal[axis])}", gray, valid, H, cfg)


def extract(view, family, gray, mask, h, cfg):
    finder = cv2.SIFT_create(nfeatures=cfg["maxFeaturesPerWarp"], contrastThreshold=.02)
    valid = cv2.erode(mask.astype(np.uint8), np.ones((3, 3), np.uint8))
    kp, d = finder.detectAndCompute(gray, valid*255)
    if not kp:
        return Warped(family, view.key, np.empty((0, 2)), None)
    pts = np.array([k.pt for k in kp], dtype=float)
    xy = cv2.perspectiveTransform(pts[:, None, :], np.linalg.inv(h)).reshape(-1, 2)
    height, width = view.mask.shape
    u, v = np.rint(xy).astype(int).T
    ok = np.flatnonzero((u >= 0) & (v >= 0) & (u < width) & (v < height))
    keep = ok[view.mask[v[ok], u[ok]]][:cfg["maxFeaturesPerWarp"]]
    descriptors = np.sqrt(d[keep]/np.maximum(d[keep].sum(axis=1, keepdims=True), 1e-8))
    return Warped(family, view.key, xy[keep], descriptors)


def votes(a, b, ratio):
    """Return mutual ratio matches, prioritizing the worse of the forward and reverse ratios."""
    if min(len(a.pixels), len(b.pixels)) < 2:
        return []
    matcher = cv2.BFMatcher(cv2.NORM_L2)

    def best(x, y):
        return {m.queryIdx: (m.trainIdx, m.distance/n.distance) for m, n in matcher.knnMatch(x, y, k=2)
                if m.distance < ratio*n.distance}
    ab = best(a.descriptors, b.descriptors)
    ba = best(b.descriptors, a.descriptors)
    return [(max(cost, ba[j][1]), a.pixels[i], b.pixels[j]) for i, (j, cost) in ab.items()
            if j in ba and ba[j][0] == i]


def unique_votes(matches, separation):
    """No repeated pixel or orientation can contribute twice to one pose."""
    from collections import defaultdict
    grids = [defaultdict(list), defaultdict(list)]

    def nearby(grid, point, cell):
        x, y = cell
        for dx, dy in product((-1, 0, 1), repeat=2):
            for old in grid.get((x+dx, y+dy), ()):
                if (old-point) @ (old-point) < separation**2:
                    return True
        return False

    xy = []
    for _, x, y in sorted(matches, key=lambda v: v[0]):
        u, v = (tuple(np.floor(q/separation).astype(int)) for q in (x, y))
        if nearby(grids[0], x, u) or nearby(grids[1], y, v):
            continue
        grids[0][u].append(x)
        grids[1][v].append(y)
        xy.append([*x, *y])
    return np.array(xy, dtype=float).reshape(-1, 4)


def match_rigs(first, medians, cfg):
    validate_sequence(first)
    require(len({v.camera_id for v in first}) == len(first) == len(medians) <= 8, "RIG_COUNT")
    samples = [(list(affine_bank(v, cfg)), list(plane_bank(v, m, cfg))) for v, m in zip(first, medians, strict=True)]
    results = {}
    for i, j in combinations(range(len(first)), 2):
        a, p = samples[i]
        b, q = samples[j]
        sparse = [m for left, right in product(a, b) for m in votes(left, right, cfg["ratio"])]
        plane = [m for left, right in product(p, q) if left.family == right.family
                 for m in votes(left, right, cfg["ratio"])]
        results[i, j] = {name: unique_votes(rows, cfg["minControlSeparationPx"]) for name, rows in
                         (("affine", sparse), ("planeAndAffine", sparse+plane))}
    return results
