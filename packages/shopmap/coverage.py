"""Projection into the publisher's diagnostic window. Missing views remain unknown."""
from __future__ import annotations

from itertools import combinations
from time import perf_counter

import cv2
import numpy as np
from scipy.spatial import cKDTree

from .capture import stats, require, validate_sequence
from .stereo_depth import plane_ransac


def lattice(bounds, cell_size):
    low = np.array(bounds[:2])
    shape = np.rint((np.array(bounds[2:])-low)/cell_size).astype(int)
    require((shape > 0).all() and np.prod(shape) <= 40000, "LATTICE_BUDGET")
    xy = np.indices(tuple(shape[::-1]))[::-1].reshape(2, -1).T
    return np.column_stack([low+(xy+.5)*cell_size, np.zeros(len(xy))]), tuple(map(int, shape[::-1]))


def depth_at_floor(view, evidence, grid, band, yaw_deg=0.):
    """Compare measured depth with the projection of the nominal floor in the same raster."""
    require(evidence.matches(view), "FLOOR_DEPTH_SCOPE")
    e = view.reference_e.copy()
    if yaw_deg:
        e = cv2.Rodrigues(np.array([0., np.deg2rad(yaw_deg), 0.]))[0] @ e
    optical = grid @ e[:, :3].T + e[:, 3]
    pixel = optical @ view.k.T
    pixel = pixel[:, :2] / np.maximum(optical[:, 2:], 1e-10)
    u, v = np.rint(pixel).astype(np.int64).T
    h, w = view.mask.shape
    visible = (optical[:, 2] > 0) & (u >= 0) & (u < w) & (v >= 0) & (v < h)
    visible[visible] &= view.mask[v[visible], u[visible]]
    delta = np.full(len(grid), np.nan)
    if len(evidence.world) >= 3 and visible.any():
        distance, nearest = cKDTree(evidence.pixels).query(pixel[visible], k=3)
        dense = distance[:, -1] <= 3
        # Under perturbation the image evidence is fixed. Only the hypothesized floor ray changes.
        source = view.reference_e
        z = evidence.world @ source[2, :3] + source[2, 3]
        selected = np.flatnonzero(visible)[dense]
        delta[selected] = np.median(z[nearest[dense]], axis=1) - optical[selected, 2]
    return dict(fov=visible, floor=np.abs(delta) <= band, occluded=delta < -band,
                beyond=delta > band, delta=delta)


def reduce_views(maps):
    return {k: np.logical_or.reduce([m[k] for m in maps]) for k in ("fov", "floor", "occluded", "beyond")}


def metrics(maps):
    union = reduce_views(maps)
    counts = np.sum([m["floor"] for m in maps], axis=0)
    assessed = union["floor"] | union["occluded"] | union["beyond"]
    seen = int(assessed.sum())
    # Camera rays, not area: one camera can see a point another camera cannot.
    rays = sum(int((m["floor"] | m["occluded"] | m["beyond"]).sum()) for m in maps)
    hidden = sum(int(m["occluded"].sum()) for m in maps)
    return dict(windowCells=len(counts), fieldOfViewCells=int(union["fov"].sum()),
                fovRatio=float(union["fov"].mean()), depthAssessedCells=seen,
                depthAssessedRatio=seen/len(counts), unknownCells=len(counts)-seen,
                floorCandidateCells=int(union["floor"].sum()), multiViewFloorCells=int((counts >= 2).sum()),
                hiddenRays=hidden, assessedRays=rays, occludedRayFraction=hidden/rays if rays else None)


def runs(mask):
    """Half-open integer grid spans, bottom row first in the world (+Y) direction."""
    result = []
    for y, row in enumerate(mask):
        edges = np.flatnonzero(np.diff(np.r_[False, row, False])).reshape(-1, 2)
        result.extend([[y, int(a), int(b)] for a, b in edges])
    return result


def plane_summary(evidences, cfg, bounds):
    lo, hi = cfg["floorCandidatesZ"]
    source = []
    for evidence in evidences:
        p = evidence.world
        sample = p[(p[:, 2] >= lo) & (p[:, 2] <= hi) & (p[:, 0] >= bounds[0]) & (p[:, 0] < bounds[2])
                   & (p[:, 1] >= bounds[1]) & (p[:, 1] < bounds[3])]
        # Equal cap for each camera and timestamp. This is a Z-conditioned hypothesis only.
        if len(sample):
            source.append(sample[np.linspace(0, len(sample)-1, min(len(sample), 3000), dtype=int)])
    if not source:
        return None
    points = np.concatenate(source)
    result = plane_ransac(points, band=cfg["floorBand"], max_tilt=cfg["planeAngleLimit"])
    if result:
        result["allCandidateResidual"] = stats(np.abs(points @ result["normal"] + result["offset"]))
        result["selection"] = "PUBLISHER_Z_PRIOR_NOT_FLOOR_LABELS"
    return result


def grid_evaluation(views, rigs, depths, cfg, bounds):
    begin = perf_counter()
    validate_sequence(views)
    require(len({r.camera_id for r in rigs}) == len(rigs) and len(rigs) >= 2 and
            sorted(i for r in rigs for i in r.capture_ids) == sorted(v.image_id for v in views), "RIG_SCOPE")
    spacing = cfg["cellSize"]
    centers, shape = lattice(bounds, spacing)
    by_id = {v.image_id: v for v in views}
    per_image, by_camera, summary, layers = {}, {}, [], []
    for rig, group in zip(rigs, depths, strict=True):
        require([e.image_id for e in group] == rig.capture_ids and all(
            by_id[e.image_id].scope == rig.scope == e.scope and
            by_id[e.image_id].camera_id == rig.camera_id == e.camera_id for e in group), "DEPTH_SCOPE")
        maps = []
        for e in group:
            m = depth_at_floor(by_id[e.image_id], e, centers, cfg["floorBand"])
            per_image[e.image_id] = m
            maps.append(m)
        combined = reduce_views(maps)
        by_camera[rig.camera_id] = combined
        first = by_id[group[0].image_id]
        changed = depth_at_floor(first, group[0], centers, cfg["floorBand"], yaw_deg=1.)
        summary.append(dict(cameraId=rig.camera_id, union=metrics([combined]), first=metrics(maps[:1]),
                            yawPlusOne=metrics([changed]), changedFovCells=int((maps[0]["fov"] ^ changed["fov"]).sum()),
                            changedFloorCells=int((maps[0]["floor"] ^ changed["floor"]).sum()),
                            depth=[d.metrics for d in group]))
        layers.append(dict(cameraId=rig.camera_id, **{k: runs(combined[k].reshape(shape)) for k in combined}))
    sensitivity, prefixes = {}, []
    for key in by_camera:
        sensitivity[key] = metrics([m for k, m in by_camera.items() if k != key])
    lookup = {r.image_id: r for group in depths for r in group}
    for size in sorted({5, 10, 15, 20, len(views)}):
        if size > len(views):
            continue
        subset = views[:size]
        keys = sorted({v.camera_id for v in subset})
        estimates = [reduce_views([per_image[v.image_id] for v in subset if v.camera_id == key]) for key in keys]
        fit = plane_summary([lookup[v.image_id] for v in subset], cfg, bounds)
        prefixes.append(dict(images=size, distinctCameras=len(keys), coverage=metrics(estimates), plane=fit))
    paired = []
    for left, right in combinations(rigs, 2):
        # Compare distance-to-Z classifications only. No physical synchronization is implied.
        a, b = by_camera[left.camera_id], by_camera[right.camera_id]
        both = (a["floor"] | a["occluded"] | a["beyond"]) & (b["floor"] | b["occluded"] | b["beyond"])
        paired.append(dict(cameras=[left.camera_id, right.camera_id], commonCells=int(both.sum()),
                           bothFloor=int((a["floor"] & b["floor"]).sum()),
                           onlyOneFloor=int(((a["floor"] ^ b["floor"]) & both).sum())))
    all_maps = list(by_camera.values())
    union = reduce_views(all_maps)
    floor_votes = np.sum([m["floor"] for m in all_maps], axis=0)
    assessed = union["floor"] | union["occluded"] | union["beyond"]
    same_frame = [per_image[r.capture_ids[0]] for r in rigs]
    out = dict(cellSize=spacing, bounds=bounds, shape=list(shape), order="row +Y, column +X. Runs [row,x0,x1)",
               cameras=layers, floor=runs((floor_votes >= 2).reshape(shape)),
               single=runs((floor_votes == 1).reshape(shape)), unknown=runs((~assessed).reshape(shape)),
               foreground=runs((union["occluded"] & (floor_votes == 0)).reshape(shape)))
    report = dict(window="hist-aabb diagnostic lattice only", depthSupport="three nearest valid stereo points within 3px",
                  aggregation="any frame per fixed camera, may include moving occluders", cameras=summary,
                  firstFrame=metrics(same_frame), allFrames=metrics(all_maps), prefixes=prefixes,
                  leaveOneCameraOut=sensitivity, commonCellConsistency=paired,
                  elapsedMs=(perf_counter()-begin)*1000)
    return out, report
