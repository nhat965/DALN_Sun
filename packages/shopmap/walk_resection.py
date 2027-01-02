"""Localize additional photographs from fixed triangulated tracks without expanding the map."""
from collections import defaultdict

import cv2
import numpy as np

from .capture import require, stats
from .multiview import hull_fraction, mutual
from .sparse_sfm import reproject
from .walk_focus import policy


def votes(target, features, anchors, indices, ratio, minimum):
    """A single training view or ambiguous product texture cannot assign a landmark."""
    links = defaultdict(lambda: defaultdict(set))
    for camera in anchors:
        matches = mutual(features[target].desc, features[camera].desc, ratio)
        for candidate, key in matches:
            landmark = indices.get((camera, int(key)))
            if landmark is not None:
                links[int(candidate)][landmark].add(camera)
    unique = defaultdict(list)
    for key, mapping in links.items():
        if len(mapping) == 1:
            point, support = next(iter(mapping.items()))
            if len(support) >= minimum:
                unique[point].append(key)
    return sorted((point, matches[0]) for point, matches in unique.items() if len(matches) == 1)


def separation(points, pose, anchors):
    def rays(e):
        offsets = points + e[:, :3].T @ e[:, 3]
        return offsets/np.maximum(np.linalg.norm(offsets, axis=1, keepdims=True), 1.e-12)
    current = rays(pose)
    return float(min(np.median(np.rad2deg(np.arccos(np.clip((rays(e)*current).sum(axis=1), -1., 1.))))
                     for e in anchors))


def attempt(view, pairs, xyz, xy, cfg, params, anchors):
    info = dict(imageId=view.image_id, matches=len(pairs), status="UNAVAILABLE")

    def fail(reason):
        return {**info, "reason": reason}, None

    if not pairs:
        return fail("NO_CORROBORATED_POINTS")
    landmarks, keys = np.array(pairs).T
    # Split before any pose computation. Reserved correspondences are never fitted.
    x, u = xyz[landmarks], xy[keys]
    check = landmarks % 4 == 0
    train = ~check
    info.update(reserved=int(check.sum()), train=int(train.sum()))
    if info["reserved"] < params["minCheck"] or info["train"] < params["minFit"]:
        return fail("INSUFFICIENT_POINTS")
    k = view.k
    try:
        ok, r, t, inliers = cv2.solvePnPRansac(x[train], u[train], k, None, iterationsCount=500,
                                               reprojectionError=cfg["maxReprojectionPx"], confidence=.999,
                                               flags=cv2.SOLVEPNP_EPNP)
        if not ok or inliers is None or len(inliers) < params["minFit"]:
            return fail("PNP_SUPPORT")
        ids = np.flatnonzero(train)[inliers.ravel()]
        r, t = cv2.solvePnPRefineLM(x[ids], u[ids], k, None, r, t)
    except cv2.error:
        return fail("PNP_DEGENERATE")
    pose = np.column_stack((cv2.Rodrigues(r)[0], t))
    if not np.isfinite(pose).all():
        return fail("INVALID_POSE")
    projection, front = reproject(x, k, pose)
    errors = np.linalg.norm(projection-u, axis=1)
    good = front & (errors <= cfg["maxReprojectionPx"])
    support = good & train
    valid = good & check
    info.update(inliers=int(support.sum()), heldInliers=int(valid.sum()),
                heldReprojectionPx=stats(errors[front & check]), hullFraction=hull_fraction(u[support], view))
    if info["inliers"] < params["minFit"] or info["hullFraction"] < cfg["minHullFraction"]:
        return fail("WEAK_SUPPORT")
    if info["heldInliers"] < max(params["minCheck"], params["minFraction"]*info["reserved"]):
        return fail("HELD_DISAGREEMENT")
    angular = separation(x[good], pose, anchors)
    info["minimumMedianAngleDeg"] = angular
    if angular <= params["minimumDeg"]:
        return fail("REPEATED_CENTER")
    return {**info, "status": "RESECTED_REVIEW_ONLY"}, (pose, errors[support])


def resect(views, features, poses, xyz, indices, cfg):
    params = policy()["resection"]
    require(2 <= len(poses) <= len(views) <= 20 and len(xyz) <= 1500 and len(features) == len(views)
            and all(f.key == v.key and f.method == "WALK_ROOTSIFT" for v, f in zip(views, features))
            and all(v.reference_e is None for v in views), "RESECTION_SCOPE")
    localized, diagnostics = {}, []
    seen = {views[i].source_hash for i in poses}
    for i, view in enumerate(views):
        if i in poses:
            continue
        if view.source_hash in seen:
            diagnostics.append(dict(imageId=view.image_id, status="UNAVAILABLE", reason="EXACT_DUPLICATE", matches=0))
            continue
        cv2.setRNGSeed(37+i)
        keys = votes(i, features, poses, indices, cfg["ratio"], params["minAnchors"])
        # Additional poses can only veto a coincident center, never supply evidence.
        anchors = [*poses.values(), *(p for p, _ in localized.values())]
        report, outcome = attempt(view, keys, xyz, features[i].xy, cfg, params, anchors)
        diagnostics.append(report)
        if outcome is not None:
            localized[i] = outcome
            seen.add(view.source_hash)
    return localized, diagnostics
