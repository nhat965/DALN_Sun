"""Independent sampling and three-view consistency of real retail image sequences.

The temporal midpoints supply probe locations only. Sparse LK is used as an
image correspondence check and never to follow people, build identities or
fit a pose. These checks do not provide surveyed positions.
"""
from __future__ import annotations

from dataclasses import dataclass
import cv2
import numpy as np
from scipy.spatial import cKDTree

from .capture import digest, require, stats, validate_sequence
from .multiview import triangulate


@dataclass(frozen=True)
class Probe:
    keys: tuple
    xy: np.ndarray
    separated: np.ndarray
    attempted: int


def bounded(xy, mask, margin):
    y, x = mask.shape
    finite = np.isfinite(xy).all(axis=1)
    ok = finite & (xy[:, 0] >= margin) & (xy[:, 0] < x-margin) & (xy[:, 1] >= margin) & (xy[:, 1] < y-margin)
    coords = np.rint(xy[ok]).astype(int)
    ok[ok] = mask[coords[:, 1], coords[:, 0]]
    return ok


def correspond(source, target, xy, mask, cfg):
    params = dict(winSize=(cfg["windowPx"],)*2, maxLevel=cfg["pyramidLevels"],
                  criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 24, .01))
    y, good, err = cv2.calcOpticalFlowPyrLK(source, target, xy, None, **params)
    passed = (good.ravel() == 1) & bounded(y, mask, cfg["marginPx"])
    passed[passed] = err[passed, 0] <= cfg["maxMeanDifference"]
    if passed.any():
        back, usable, err = cv2.calcOpticalFlowPyrLK(target, source, y[passed], None, **params)
        valid = (usable.ravel() == 1) & bounded(back, mask, cfg["marginPx"])
        valid[valid] = (err[valid, 0] <= cfg["maxMeanDifference"]) & (
            np.linalg.norm(back[valid]-xy[passed][valid], axis=1) <= cfg["maxRoundTripPx"])
        passed[passed] = valid
    return y, passed


def probes(views, midpoints, centers, cfg):
    validate_sequence(views)
    require(len(views) >= 3 and len(midpoints) == len(views)-1 and len(centers) == len(views), "PROBE_LENGTH")
    ref = views[0]
    require(all(v.gray.shape == ref.gray.shape and np.array_equal(v.mask, ref.mask) and v.reference_e is None
                for v in views) and all(m.shape == ref.gray.shape and m.dtype == np.uint8 for m in midpoints),
            "PROBE_RASTERS")
    # Compare to the union of all extracted feature locations, not just the final inliers.
    trees = [cKDTree(points) if len(points) else None for points in centers]
    h, w = ref.gray.shape
    a, d = cfg["marginPx"], cfg["gridStepPx"]
    grid = np.mgrid[a+d//2:h-a:d, a+d//2:w-a:d].reshape(2, -1).T[:, ::-1].astype(np.float32)
    inset = cv2.erode(ref.mask.astype(np.uint8), np.ones((2*a+1, 2*a+1), np.uint8)) != 0
    grid = grid[bounded(grid, inset, a)]
    require(0 < len(grid) <= 3000, "PROBE_GRID")
    checks = []
    for i, source in enumerate(midpoints[:-1]):
        group = views[i:i+3]
        xy, ok = zip(*(correspond(source, v.gray, grid, inset, cfg) for v in group))
        hits = np.logical_and.reduce(ok)
        tracked = np.stack(xy)[:, hits, :].astype(float)
        away = np.ones(int(hits.sum()), bool)
        for pts, tree in zip(tracked, trees[i:i+3], strict=True):
            if tree:
                away &= tree.query(pts)[0] > cfg["exclusionPx"]
        checks.append(Probe(tuple(v.key for v in group), tracked, away, len(grid)))
    return checks


def transfer_triplet(group, transforms, xy, cfg):
    a, b, c = group
    ea, eb, ec = transforms
    world, both, outer, angle = triangulate(a, c, ea, ec, xy[0], xy[2])
    middle = world @ eb[:, :3].T + eb[:, 3]
    front = both & (middle[:, 2] > 1.e-8)
    pix = middle @ b.k.T
    residual = np.linalg.norm(pix[:, :2]/np.where(front[:, None], pix[:, 2:], 1.)-xy[1], axis=1)
    assess = front & (angle >= cfg["minParallaxDeg"]) & (outer <= cfg["maxReprojectionPx"])
    transfer = assess & (residual <= cfg["maxReprojectionPx"])
    return front, assess, transfer, residual


def agreement(views, checks, result, cfg):
    validate_sequence(views)
    ids = {v.image_id for v in views}
    poses = {c["imageId"]: np.array(c["worldToCamera"]) for c in result["cameras"]}
    require(len(poses) == result["registeredCameras"] and set(poses) <= ids and len(checks) == len(views)-2,
            "PROBE_SCOPE")
    lookup = {v.image_id: v for v in views}
    for camera in result["cameras"]:
        view = lookup[camera["imageId"]]
        require(camera["cameraId"] == view.camera_id and camera["resolution"] == list(view.gray.shape[::-1])
                and np.array_equal(view.k, camera["intrinsicMatrix"])
                and camera.get("calibrationVersion") == result.get("calibrationVersion")
                and camera.get("coordinateFrame") == result.get("coordinateFrame"), "PROBE_INTRINSICS")
    if result.get("calibrationVersion"):
        import json
        origin = [(lookup[c["imageId"]].key, c["intrinsicMatrix"], c["worldToCamera"]) for c in result["cameras"]]
        require(digest(json.dumps(origin, allow_nan=False, separators=(",", ":")).encode()) ==
                result["calibrationVersion"], "PROBE_CALIBRATION")
    groups = {k: dict(probes=0, available=0, front=0, assessed=0, transferred=0, errors=[])
              for k in ("all", "separated")}
    slots = []
    for i, probe in enumerate(checks):
        group = views[i:i+3]
        require(tuple(v.key for v in group) == probe.keys, "PROBE_SCOPE")
        present = all(v.image_id in poses for v in group)
        n = len(probe.separated)
        if n and present:
            front, eligible, transferred, errors = transfer_triplet(group, [poses[v.image_id] for v in group],
                                                                probe.xy, cfg)
        slots.append([i, present, n, int(probe.separated.sum())])
        for name, mask in (("all", np.ones(n, bool)), ("separated", probe.separated)):
            record = groups[name]
            record["probes"] += int(mask.sum())
            if not n or not present:
                slots[-1].extend([None, None])
                continue
            record["available"] += int(mask.sum())
            record["front"] += int((front & mask).sum())
            record["assessed"] += int((eligible & mask).sum())
            record["transferred"] += int((transferred & mask).sum())
            record["errors"].extend(errors[eligible & mask])
            slots[-1].extend([int((eligible & mask).sum()), int((transferred & mask).sum())])
    for r in groups.values():
        r["midReprojectionPx"] = stats(r.pop("errors"))
        r["fractionOfPool"] = r["transferred"]/r["probes"] if r["probes"] else None
        r["fractionOfAssessed"] = r["transferred"]/r["assessed"] if r["assessed"] else None
    return dict(availableTriples=sum(entry[1] for entry in slots), triples=len(slots), grid=sum(p.attempted for p in checks),
                slots=slots, **groups)
