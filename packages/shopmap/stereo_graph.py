"""Exploratory one-hop pose graph. Resolve independent relative scales from the same anchor eye."""
from __future__ import annotations

from itertools import combinations
import json
import numpy as np
from scipy.spatial import cKDTree

from .capture import digest, require, stats, validate_sequence
from .multiview import mutual, triangulate
from .repeatability import score_pose, relative_pose
from .sparse_sfm import camera_record


def anchored(edge, center):
    if edge.i == center:
        return edge.j, edge.relative, edge.pairs
    r, t = edge.relative[:, :3], edge.relative[:, 3]
    return edge.i, np.column_stack([r.T, -r.T @ t]), edge.pairs[:, ::-1]


def solve_star(views, features, edges, depths, cfg):
    """Use first capture time only. A star can be solved with few three-view landmarks.

    Translation measurements from distinct optical centers are not interchangeable.
    Local Z at the root eye is recovered by undoing the dataset-world conversion.
    """
    validate_sequence(views)
    first = min(v.frame for v in views)
    candidates = [e for e in edges if views[e.i].frame == views[e.j].frame == first and e.relative is not None]
    require(all(e.key == (views[e.i].key, views[e.j].key, "SIFT") for e in candidates)
            and all(v.key == f.key for v, f in zip(views, features, strict=True)), "STAR_SCOPE")
    degree = [sum(i in (e.i, e.j) for e in candidates) for i in range(len(views))]
    anchor = int(np.argmax(degree))
    if degree[anchor] < 2:
        return dict(status="INSUFFICIENT_BASELINES", frame=first)
    root = views[anchor]
    source = next(d for group in depths for d in group if d.image_id == root.image_id)
    require(source.scope == root.scope and source.camera_id == root.camera_id, "DEPTH_SCOPE")
    z = source.world @ root.reference_e[2, :3] + root.reference_e[2, 3]
    tree = cKDTree(source.pixels)
    poses = {anchor: np.eye(3, 4)}
    links, points, errors = [], [], {anchor: []}
    for e in candidates:
        if anchor not in (e.i, e.j):
            continue
        j, relative, pairs = anchored(e, anchor)
        x = features[anchor].xy[pairs[:, 0]]
        y = features[j].xy[pairs[:, 1]]
        # Repeated SIFT orientations of the same pixel must not cast extra votes.
        _, keep = np.unique(np.round(x, 1), axis=0, return_index=True)
        x, y = x[keep], y[keep]
        xyz, front, error, angle = triangulate(root, views[j], poses[anchor], relative, x, y)
        distances, ids = tree.query(x, k=3)
        if len(z) < 3:
            continue
        use = front & (error <= cfg["maxReprojectionPx"]) & (angle >= cfg["minParallaxDeg"])
        near = use & (distances[:, -1] <= 3)
        ratios = np.median(z[ids[near]], axis=1)/xyz[near, 2]
        if len(ratios) < 6:
            continue
        scale = float(np.median(ratios))
        pose = relative.copy()
        pose[:, 3] *= scale
        poses[j] = pose
        points.extend((xyz[use]*scale).tolist())
        links.append(dict(to=views[j].camera_id, stereoScale=stats(ratios), matches=int(use.sum()),
                          scaleMedianAbsoluteDeviation=float(np.median(abs(ratios-scale)))))
        errors[anchor].extend(error[use].tolist())
        errors[j] = error[use]
    if len(poses) < 3:
        return dict(status="INSUFFICIENT_ANCHOR_DEPTH", links=links, frame=first)
    label = ["stereo-star-v1", [(views[i].key, views[i].k.tolist(), p.tolist()) for i, p in poses.items()]]
    version = digest(json.dumps(label, allow_nan=False, separators=(",", ":")).encode())
    frame = "stereo-star:"+version
    records = [camera_record(views[i], pose, errors[i], frame, version, "LOCAL_STEREO_CANDIDATE")
               for i, pose in poses.items()]
    by_key = {(v.frame, v.camera_id): i for i, v in enumerate(views)}
    direct = []
    for i, j in combinations(list(poses)[1:], 2):
        first_pose, second_pose = poses[i], poses[j]
        transform = np.vstack((second_pose, [0, 0, 0, 1])) @ np.linalg.inv(np.vstack((first_pose, [0, 0, 0, 1])))
        for t in sorted({v.frame for v in views} - {first}):
            a, b = [by_key[t, views[idx].camera_id] for idx in (i, j)]
            f, g = features[a], features[b]
            pairs = mutual(f.desc, g.desc, cfg["ratio"])
            x, y = f.xy[pairs[:, 0]], g.xy[pairs[:, 1]]
            direct.append(dict(cameras=[views[a].camera_id, views[b].camera_id], frame=t,
                               candidate=score_pose(views[a], views[b], transform[:3], x, y, cfg),
                               publisher=score_pose(views[a], views[b], relative_pose(views[a], views[b]), x, y, cfg)))
    return dict(status="SPARSE_STEREO_CANDIDATE", frame=first, coordinateFrame=frame, anchor=root.camera_id,
                scaleStatus="ASSUMED_SCALE", scaleSource="SINGLE_EYE_STEREO_DEPTH", scaleVerified=False,
                links=links, cameras=records, pairwisePoints=points, unusedPairDiagnostics=direct,
                physicalAccuracy=None, binding="MAP_ONLY")
