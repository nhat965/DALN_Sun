"""Evaluate alternative poses without changing the original optical depth measurements."""
from dataclasses import replace
from itertools import combinations
import numpy as np

from .capture import require, stats
from .coverage import grid_evaluation
from .multiview import triangulate
from .rig_pose import depth_consensus, relative, stereo_support
from .stereo_depth import measure_depth


def timed_views(site, order, stereo_cfg, criteria):
    """All rigs, each time exactly once, separate calibration domains."""
    views, rigs, groups, lookups = [], [], [], []
    for i, spec in enumerate(site.doc["cameras"]):
        frames, rig = site._decode(spec, i, True, order)
        require(rig.camera_id == spec["id"] and len(frames) == len(order) and
                [f.frame for f in frames] == order, "CONDITIONAL_RASTERS")
        records = list(measure_depth(rig, stereo_cfg))
        groups.append(records)
        lookups.append(stereo_support(frames, records, criteria))
        views.append(frames)
        rigs.append(rig)
    require(len(views) == 6 and len({v.source_hash for group in views for v in group})
            == len(order)*len(views), "CONDITIONAL_DUPLICATES")
    return views, rigs, groups, lookups


def transfer_depth(view, evidence, target):
    """Re-express 3D support in the new frame through the same eye. Pixels and depth are invariant."""
    source = view.reference_e
    require(source is not None and (view.scope, view.image_id, view.camera_id) ==
            (evidence.scope, evidence.image_id, evidence.camera_id), "CONDITIONAL_DEPTH_SCOPE")
    optical = evidence.world @ source[:, :3].T + source[:, 3]
    world = (optical-target[:, 3]) @ target[:, :3]
    require(np.allclose(world @ target[2, :3]+target[2, 3], optical[:, 2], atol=1e-7),
            "CONDITIONAL_DEPTH_CHANGE")
    return replace(evidence, world=world)


def review_grid(sample, poses, stereo_cfg, bounds):
    views, rigs, groups, _ = sample
    changed, projected = [], []
    for i in sorted(poses):
        e = poses[i]
        if np.array_equal(e, views[i][0].reference_e):
            changed.append(views[i])
            projected.append(groups[i])
        else:
            projected.append([transfer_depth(v, row, e) for v, row in zip(views[i], groups[i], strict=True)])
            changed.append([replace(v, reference_e=e) for v in views[i]])
    time_first = [view for epoch in zip(*changed, strict=True) for view in epoch]
    grid, record = grid_evaluation(time_first, [rigs[i] for i in sorted(poses)], projected, stereo_cfg, bounds)
    return grid, record, projected


def repeat_cells(first, second):
    """Jaccard of multi-view near-plane depth support in one fixed coordinate hypothesis."""
    require(all(first[key] == second[key] for key in ("shape", "bounds", "cellSize")) and
            [c["cameraId"] for c in first["cameras"]] == [c["cameraId"] for c in second["cameras"]],
            "GRID_COMPARISON_DOMAIN")

    def keys(grid):
        return {(x, y) for y, u, v in grid["floor"] for x in range(u, v)}
    a, b = keys(first), keys(second)
    return dict(fit=len(a), held=len(b), common=len(a & b), union=len(a | b),
                jaccard=len(a & b)/len(a | b) if a or b else None)


def held_depth_pairs(first, poses, pairs, lookups, cfg):
    """Triangulate held correspondences and test against temporal stereo from held images only."""
    rows = []
    for i, j in combinations(sorted(poses), 2):
        a, b = first[i], first[j]
        x, y = (np.vstack([v[k] for v in pairs[i, j]]) for k in (1, 2))
        counts = dict(matches=len(x), accepted=0, depthAvailable=0, depthAgreement=0, dualAgreement=0)
        if len(x):
            e = relative(poses[i], poses[j])
            require(np.linalg.norm(e[:, 3]) > 1e-6, "COINCIDENT_HELD_PAIR")
            xyz, front, err, angle = triangulate(a, b, np.eye(3, 4), e, x, y)
            good = front & (err <= cfg["maxReprojectionPx"]) & (angle >= cfg["minParallaxDeg"])
            ratio, agree, meta = depth_consensus(xyz, e, lookups[i](x), lookups[j](y), good, cfg["depthRatioTolerance"])
            counts.update(accepted=int(good.sum()), depthAvailable=meta["eligible"],
                          depthAgreement=int(agree.sum()), dualAgreement=meta["dualAgreement"])
            measurement = stats(ratio)
        else:
            measurement = stats([])
        rows.append(dict(cameras=[a.camera_id, b.camera_id], counts=counts, coherentDepthRatio=measurement))
    return dict(pairs=rows, totals={k: sum(r["counts"][k] for r in rows) for k in rows[0]["counts"]})
