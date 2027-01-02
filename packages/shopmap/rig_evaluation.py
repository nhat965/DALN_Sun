"""Evaluate an unmodified scene and disconnected local pose graphs on the same unwarped pairs."""
from __future__ import annotations

from itertools import combinations

import numpy as np
from scipy.spatial import cKDTree

from .capture import require
from .multiview import extract, mutual, pose_difference
from .repeatability import relative_pose, score_pose
from .review_export import revision
from .rig_pose import estimate, forest, relative, homogeneous
from .sparse_sfm import camera_record


def evaluation_pairs(first, held, cfg):
    """No pose fitting, matching prior or depth selection on the scoring frames."""
    source = [v.camera_id for v in first]
    out = {key: [] for key in combinations(range(len(first)), 2)}
    for t in sorted({v.frame for v in held}):
        group = [v for v in held if v.frame == t]
        require([v.camera_id for v in group] == source and all(
            a.scope == b.scope and a.frame != b.frame and np.array_equal(a.k, b.k)
            for a, b in zip(first, group, strict=True)), "EVALUATION_SCOPE")
        features = [extract(v, "SIFT", cfg["maxFeatures"]) for v in group]
        for i, j in out:
            x, y = features[i], features[j]
            pairs = mutual(x.desc, y.desc, cfg["ratio"])
            out[i, j].append((t, x.xy[pairs[:, 0]], y.xy[pairs[:, 1]]))
    return out


def score(first, test_pairs, train, poses, parent):
    rows = []
    for pair, frames in test_pairs.items():
        i, j = pair
        a, b = first[i], first[j]
        found = next((part for part, _, _ in poses if i in part and j in part), None)
        model = relative(found[i], found[j]) if found else None
        ref = relative_pose(a, b)
        # An indirect pose may have seen these pixels in a different edge of its component.
        masks = []
        for k in pair:
            all_inputs = np.concatenate([v[:, :2] if u == k else v[:, 2:] for (u, w), v in train.items()
                                         if k in (u, w)])
            masks.append(cKDTree(all_inputs))
        combined = []
        for t, x, y in frames:
            separate = (masks[0].query(x)[0] > 4) & (masks[1].query(y)[0] > 4)
            combined.append(dict(frame=t, matches=len(x), separated=int(separate.sum())))
        x, y = (np.concatenate([row[k] for row in frames]) for k in (1, 2))
        keep = (masks[0].query(x)[0] > 4) & (masks[1].query(y)[0] > 4)

        def compare(e):
            return dict(all=score_pose(a, b, e, x, y, parent),
                        separated=score_pose(a, b, e, x[keep], y[keep], parent))

        rows.append(dict(cameras=[a.camera_id, b.camera_id], frames=combined, reference=compare(ref),
                         candidate=compare(model) if model is not None else None,
                         poseDifference=pose_difference(ref, model) if model is not None else None))
    return rows


def component(first, links, poses, tree, loops, method):
    """Export a local cluster with its own version. Never project it in the publisher XY frame."""
    ids = [first[i].camera_id for i in poses]
    if len(poses) < 2:
        return dict(cameraIds=ids, status="UNREGISTERED")
    version = revision([method, [[first[i].key, first[i].k.tolist(), p.tolist()] for i, p in poses.items()]])
    frame = "rig-study:"+version
    cameras = [camera_record(first[i], p, [], frame, version, "LOCAL_STEREO_CANDIDATE") for i, p in poses.items()]
    points = []
    for e in links:
        if (e.i, e.j) in tree:
            # x_i=R_i*x_anchor+t_i, with points already expressed in optical i.
            transform = np.linalg.inv(homogeneous(poses[e.i]))
            points.extend((e.points @ transform[:3, :3].T + transform[:3, 3]).tolist())
    to_ids = lambda pair: [first[k].camera_id for k in pair]
    return dict(status="MAP_ONLY", cameraIds=ids, root=ids[0], coordinateFrame=frame, reference="root_optical",
                calibrationVersion=version, scaleVerified=False, scaleSource="STEREO_DEPTH", scaleStatus="ASSUMED_SCALE",
                cameraPoses=cameras, tree=[to_ids(pair) for pair in tree], points=len(points),
                samples=np.round(np.array(points[:1500]), 6).tolist(),
                loops=[{**row, "pair": to_ids(row["pair"])} for row in loops])


def fit(method, first, matches, lookup, cfg, parent):
    links, reports, raw = [], [], {}
    for pair, candidates in matches.items():
        raw[pair] = xy = candidates[method]
        report, edge = estimate(first, pair, xy, lookup, cfg, parent)
        if edge is not None:
            links.append(edge)
        reports.append(report)
    parts = forest(len(first), links)
    clusters = [component(first, links, *c, method) for c in parts]
    return dict(method=method, edges=len(links), largestComponent=len(parts[0][0]),
                registered=sum(len(c[0]) for c in parts if len(c[0]) > 1), total=len(first),
                components=clusters, pairs=reports), parts, raw


def agreement(rows):
    comparable = [r for r in rows if r["candidate"] is not None]
    summary = dict(allPairs=len(rows), comparablePairs=len(comparable),
                   allMatches=sum(r["reference"]["all"]["symmetricEpipolarPx"]["n"] for r in rows))
    for group in ("all", "separated"):
        summary[group] = dict(matches=sum(r["reference"][group]["symmetricEpipolarPx"]["n"] for r in comparable),
                              reference=sum(r["reference"][group]["accepted"] for r in comparable),
                              candidate=sum(r["candidate"][group]["accepted"] for r in comparable))
    return summary
