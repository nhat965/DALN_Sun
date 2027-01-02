"""Screen optical-depth floor hypotheses against coarse, time-limited image regions.

The plane parameters z = ax + by + c are expressed in the source conditional
frame. Camera-specific surfaces are diagnostics and never a shared world map.
"""
from __future__ import annotations

import cv2
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

from .capture import require, stats

FLOOR, FURNITURE = 1, 2
CLASSES = {"floor": FLOOR, "furniture": FURNITURE}
NOMINAL = np.zeros(3)


def label_image(regions, size, inset):
    """Only label interiors. Deliberately leave pixels around each outline unjudged."""
    w, h = size
    require(0 < w <= 1920 and 0 < h <= 1080 and 0 <= inset <= 16 and
            set(regions) == set(CLASSES), "SCREEN_OPTIONS")
    labels = np.zeros((h, w), np.uint8)
    for key, id_ in CLASSES.items():
        require(0 < len(regions[key]) <= 32, "SCREEN_REGIONS")
        for vertices in regions[key]:
            polygon = np.asarray(vertices)
            require(polygon.dtype.kind in "iu" and polygon.ndim == 2 and polygon.shape[1] == 2
                    and 3 <= len(polygon) <= 32 and np.all((polygon >= 0) & (polygon < [w, h])),
                    "SCREEN_POLYGON")
            mask = cv2.fillPoly(np.zeros_like(labels), [polygon.astype(np.int32)], 1)
            mask = cv2.erode(mask, np.ones((2*inset+1,)*2, np.uint8)) > 0
            require(mask.any() and np.all((labels[mask] == id_) | (labels[mask] == 0)), "SCREEN_AMBIGUITY")
            labels[mask] = id_
    return labels


def region_at(labels, uv):
    u, v = np.rint(np.asarray(uv)).astype(int).T
    h, w = labels.shape
    inside = (u >= 0) & (u < w) & (v >= 0) & (v < h)
    result = np.zeros_like(u, dtype=np.uint8)
    result[inside] = labels[v[inside], u[inside]]
    return result


def tile_partition(uv, cfg, *, training):
    width, margin = cfg["tilePx"], cfg["marginPx"]
    require(0 < width <= 512 and 0 <= margin < width/2, "SCREEN_TILE")
    xy = np.floor(uv).astype(int)
    tiles, within = np.divmod(xy, width)
    keep = np.all((within >= margin) & (within < width-margin), axis=1)
    return tiles, keep & ((tiles.sum(axis=1) % 2) == int(training))


def fit_levels(evidence, mask, cfg):
    """Equal influence per tile, with no contribution from test pixels or furniture."""
    tiles, interior = tile_partition(evidence.pixels, cfg, training=True)
    keep = interior & (region_at(mask, evidence.pixels) == FLOOR)
    xy, xyz = tiles[keep], evidence.world[keep]
    unique, group, counts = np.unique(xy, axis=0, return_inverse=True, return_counts=True)
    eligible = np.flatnonzero(counts >= cfg["minTilePoints"])
    centers = np.array([np.median(xyz[group.reshape(-1) == i], axis=0) for i in eligible])
    fit = dict(points=len(xyz), tiles=len(unique), usable=len(eligible),
               medianZ=None, tilted=None, tiltDeg=None, reason=None)
    if len(centers) < cfg["minTiles"]:
        fit["reason"] = "INSUFFICIENT_TILES"
        return fit
    fit["medianZ"] = float(np.median(centers[:, 2]))
    design = np.column_stack((centers[:, :2], np.ones(len(centers))))
    if len(centers) < cfg["tiltTiles"] or np.linalg.matrix_rank(design) < 3:
        fit["reason"] = "TILT_UNDERDETERMINED"
        return fit
    result = least_squares(lambda x: design @ x - centers[:, 2], [0., 0., fit["medianZ"]],
                           loss="soft_l1", f_scale=cfg["band"]/2, max_nfev=150)
    if not result.success or not np.isfinite(result.x).all():
        fit["reason"] = "TILT_NUMERICAL"
        return fit
    fit["tiltDeg"] = float(np.rad2deg(np.arctan(np.linalg.norm(result.x[:2]))))
    if fit["tiltDeg"] <= cfg["tiltLimitDeg"]:
        fit["tilted"] = result.x.tolist()
    else:
        fit["reason"] = "TILT_LIMIT"
    return fit


class OpticalRays:
    """The depth estimate stays in the same sensor0 frame for all hypotheses."""

    def __init__(self, view, evidence):
        require(view.reference_e is not None and (view.scope, view.camera_id, view.image_id) ==
                (evidence.scope, evidence.camera_id, evidence.image_id), "SCREEN_SCOPE")
        e = view.reference_e
        self.view = view
        self.centre = -e[:, :3].T @ e[:, 3]
        self.directions = np.linalg.inv(view.k).T @ e[:, :3]
        self.z = evidence.world @ e[2, :3] + e[2, 3]
        self.index = cKDTree(evidence.pixels) if len(self.z) >= 3 else None

    def sample(self, uv):
        output = np.full(len(uv), np.nan)
        if self.index is not None:
            distance, nearest = self.index.query(uv, k=3)
            valid = (distance[:, -1] <= 3) & (region_at(self.view.mask, uv) > 0)
            output[valid] = np.median(self.z[nearest[valid]], axis=1)
        return output

    def residual(self, uv, plane, depth):
        """Signed optical Z deviation, with invalid or backward intersections unknown."""
        if plane is None:
            return np.full(len(uv), np.nan)
        a, b, c = plane
        normal = np.array([-a, -b, 1.])
        dots = np.column_stack((uv, np.ones(len(uv)))) @ self.directions @ normal
        target = np.divide(c - self.centre @ normal, dots, where=np.abs(dots) > 1e-9,
                           out=np.full(len(dots), np.nan))
        return np.where((target > 0) & (depth > 0), depth-target, np.nan)

    def context(self, uv, centre_error, band):
        votes = np.zeros(len(uv), dtype=int)
        against = votes.copy()
        for x in (-8, 0, 8):
            for y in (-8, 0, 8):
                if x == y == 0:
                    continue
                offset = uv+[x, y]
                residual = self.residual(offset, NOMINAL, self.sample(offset))
                votes += np.abs(residual) <= band
                against += np.abs(residual) > band
        # A missing centre is not a rejection. A resolved negative centre needs no vote.
        valid = np.isfinite(centre_error)
        hit = valid & (np.abs(centre_error) <= band)
        assessed = valid & (~hit | (votes >= 5) | (against >= 5))
        return assessed, hit & (votes >= 5)


def rates(rows):
    result = {}
    for cls in CLASSES:
        n, known, hits = (sum(r[cls][name] for r in rows) for name in ("tested", "assessed", "near"))
        require(0 <= hits <= known <= n, "SCREEN_COUNTS")
        result[cls] = dict(tested=n, assessed=known, near=hits, unknown=n-known,
                           nearAmongAssessed=hits/known if known else None, coverage=known/n if n else None)
    return result


def evaluate(rays, labels, cfg, shared, local):
    h, w = labels.shape
    v, u = np.mgrid[0:h:cfg["stepPx"], 0:w:cfg["stepPx"]]
    uv = np.column_stack((u.ravel(), v.ravel()))
    _, interior = tile_partition(uv, cfg, training=False)
    uv = uv[interior & (region_at(labels, uv) != 0) & (region_at(rays.view.mask, uv) > 0)]
    classes = region_at(labels, uv)
    band = cfg["band"]
    depth = rays.sample(uv)
    results = {}

    def record(key, assessed, accepted):
        result = {}
        for cls, code in CLASSES.items():
            group = classes == code
            result[cls] = dict(tested=int(group.sum()), assessed=int((assessed & group).sum()),
                               near=int((accepted & group).sum()))
        results[key] = rates([result])

    def level(z):
        return None if z is None else (0., 0., z)
    errors = {}
    for method, plane in (("nominal", NOMINAL), ("shared", level(shared)), ("local", level(local["medianZ"])),
                          ("tilted", local["tilted"])):
        err = rays.residual(uv, plane, depth)
        record(method, np.isfinite(err), np.abs(err) <= band)
        f = err[(classes == FLOOR) & np.isfinite(err)]
        errors[method] = dict(absolute=stats(np.abs(f)), medianSigned=float(np.median(f)) if len(f) else None)
        if method == "nominal":
            record("context", *rays.context(uv, err, band))
    return dict(methods=results, floorOpticalResidual=errors)
