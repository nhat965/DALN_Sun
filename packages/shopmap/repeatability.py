"""Exploratory robustness checks for a fixed rig. No corrected calibration is published."""
from __future__ import annotations

from itertools import combinations
from time import perf_counter
import cv2
import numpy as np
from scipy.spatial import cKDTree

from .capture import Capture, digest, require, stats, validate_sequence
from .coverage import depth_at_floor, lattice, metrics, plane_summary, reduce_views
from .multiview import Features, match_pair, mutual, pose_difference, triangulate


def stable_medians(views):
    validate_sequence(views)
    outputs = []
    for camera in dict.fromkeys(v.camera_id for v in views):
        group = [v for v in views if v.camera_id == camera]
        v = group[0]
        require(len(group) >= 3 and v.reference_e is not None and all(
            np.array_equal(p.k, v.k) and np.array_equal(p.reference_e, v.reference_e) for p in group), "FIXED_CAMERA")
        stack = np.stack([p.gray for p in group])
        stable = (np.ptp(stack, axis=0) <= 24) & np.logical_and.reduce([p.mask for p in group])
        mask = cv2.erode(stable.astype(np.uint8), np.ones((3, 3), np.uint8)) != 0
        pin = digest(("median-v1|"+"|".join(p.source_hash for p in group)).encode())
        outputs.append(Capture(v.scope, camera+"_median", camera, pin, np.median(stack, axis=0).astype(np.uint8),
                               mask, v.k, v.intrinsic_source, None, v.reference_e,
                               dict(derivedFrom=[p.image_id for p in group])))
    return outputs


def tilted_features(view, augmented, limit):
    start = perf_counter()
    h, w = view.gray.shape
    settings = [(0, 1.)] + ([(angle, 1.7) for angle in (0, 45, 90, 135)] if augmented else [])
    records = []
    # The temporal mask was already eroded. A second, wide erosion suppresses
    # precisely the textured areas where tiny temporal changes are common.
    mask = view.mask.astype(np.uint8)
    for angle, tilt in settings:
        transform = cv2.getRotationMatrix2D((0., 0.), angle, 1.)
        transform[1] /= tilt
        corners = np.array([[0, 0], [w, 0], [0, h], [w, h]]) @ transform[:, :2].T
        transform[:, 2] = -np.min(corners, axis=0)
        dims = tuple(np.ceil(np.ptp(corners, axis=0)).astype(int))
        gray = cv2.warpAffine(view.gray, transform, dims, flags=cv2.INTER_LINEAR)
        support = cv2.warpAffine(mask, transform, dims, flags=cv2.INTER_NEAREST)
        kp, desc = cv2.SIFT_create(nfeatures=limit).detectAndCompute(gray, support*255)
        if not kp:
            continue
        inverse = cv2.invertAffineTransform(transform)
        xy = np.array([p.pt for p in kp]) @ inverse[:, :2].T + inverse[:, 2]
        records.extend((p.response, uv, d) for p, uv, d in zip(kp, xy, desc))
    cells, points, vectors = set(), [], []
    for _, uv, desc in sorted(records, key=lambda a: -a[0]):
        cell = tuple(np.floor(uv/2).astype(int))
        if cell not in cells:
            points.append(uv)
            cells.add(cell)
            vectors.append(desc)
        if len(points) >= limit:
            break
    method = "AFFINE_ROOT_SIFT" if augmented else "ROOT_SIFT"
    desc = np.asarray(vectors)
    if vectors:
        desc = np.sqrt(desc/np.maximum(desc.sum(axis=1, keepdims=True), 1e-8))
    return Features(view.key, method, np.asarray(points).reshape(-1, 2), desc if vectors else None,
                    (perf_counter()-start)*1000)


def stable_trial(views, cfg, affine=False):
    maximum = cfg["matching"]["maxFeatures"]
    feats = [tilted_features(v, affine, maximum) for v in views]
    edges = [match_pair(i, j, views, feats, cfg["matching"], cfg["selection"]["seed"])
             for i, j in combinations(range(len(views)), 2)]
    return feats, edges


def relative_pose(a, b):
    ea, eb = a.reference_e, b.reference_e
    r = eb[:, :3] @ ea[:, :3].T
    return np.column_stack([r, eb[:, 3]-r @ ea[:, 3]])


def score_pose(a, b, e, x, y, cfg):
    if not len(x):
        return dict(symmetricEpipolarPx=stats([]), positive=0, accepted=0)
    tx, ty, tz = e[:, 3]
    cross = np.array([[0, -tz, ty], [tz, 0, -tx], [-ty, tx, 0]])
    f = np.linalg.inv(b.k).T @ cross @ e[:, :3] @ np.linalg.inv(a.k)
    x1, x2 = np.c_[x, np.ones(len(x))], np.c_[y, np.ones(len(y))]
    l2, l1 = x1 @ f.T, x2 @ f
    numer = np.abs(np.sum(l2*x2, axis=1))
    dist = np.mean([numer/np.maximum(np.linalg.norm(line[:, :2], axis=1), 1e-10) for line in (l1, l2)], axis=0)
    _, good, err, deg = triangulate(a, b, np.eye(3, 4), e, x, y)
    accepted = good & (err <= cfg["maxReprojectionPx"]) & (deg >= cfg["minParallaxDeg"])
    return dict(symmetricEpipolarPx=stats(dist), positive=int(good.sum()), accepted=int(accepted.sum()))


def holdout(views, features, edges, cfg):
    validate_sequence(views)
    frame = min(v.frame for v in views)
    indices = {(v.camera_id, v.frame): i for i, v in enumerate(views)}
    rows = []
    for edge in edges:
        i, j = edge.i, edge.j
        if views[i].frame != frame or views[j].frame != frame or edge.relative is None:
            continue
        a, b = views[i], views[j]
        require(edge.key == (a.key, b.key, "SIFT"), "FIT_SCOPE")
        reference = relative_pose(a, b)
        fit = edge.relative
        # RANSAC saw all mutual correspondences, including its outliers.
        candidates = mutual(features[i].desc, features[j].desc, cfg["ratio"])
        require(len(candidates) == edge.report["matches"], "FIT_MATCH_SET")
        used = [cKDTree(features[k].xy[candidates[:, n]]) for n, k in enumerate([i, j])]
        tests = []
        for t in sorted({v.frame for v in views} - {frame}):
            p, q = [features[indices[v.camera_id, t]] for v in (a, b)]
            pairs = mutual(p.desc, q.desc, cfg["ratio"])
            x, y = p.xy[pairs[:, 0]], q.xy[pairs[:, 1]]
            fresh = (used[0].query(x)[0] > 4) & (used[1].query(y)[0] > 4)
            scores = dict(frame=t)
            for name, e in (("publisher", reference), ("candidate", fit)):
                scores[name] = dict(all=score_pose(a, b, e, x, y, cfg),
                                    separated=score_pose(a, b, e, x[fresh], y[fresh], cfg))
            tests.append(scores)
        rows.append(dict(cameras=[a.camera_id, b.camera_id], trainFrame=frame, trainCount=len(edge.pairs),
                         fitDescriptors=len(candidates), separation="over 4 px from every mutual fit input in both images",
                         trainCountUnit="accepted descriptor pairs, not independent landmarks",
                         difference=pose_difference(reference, fit), tests=tests))
    return rows


def tilted_floor(views, depths, bounds, cfg):
    by_id = {v.image_id: v for v in views}
    proposal = plane_summary([group[0] for group in depths], cfg, bounds)
    if not proposal:
        return dict(status="INSUFFICIENT_DEPTH")
    centers, _ = lattice(bounds, cfg["cellSize"])
    n = np.array(proposal["normal"])
    tilted = centers.copy()
    tilted[:, 2] = -(centers @ n + proposal["offset"])/n[2]
    out = dict(trainPlane=proposal, referenceZ=0, status="EXPLORATORY")
    for name, grid in (("reference", centers), ("proposal", tilted)):
        maps = [reduce_views([depth_at_floor(by_id[e.image_id], e, grid, cfg["floorBand"]) for e in group[1:]])
                for group in depths]
        out[name] = metrics(maps)
    return out
