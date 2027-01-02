"""Bounded RootSIFT image sequence. Tracks span camera observations of static keypoints only."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import replace
from itertools import combinations
from time import perf_counter
import json

import numpy as np

from .capture import PROTOCOL, digest, require, validate_sequence
from .multiview import extract, match_pair, triangulate

PLAN = PROTOCOL.with_name("spatial-walk-v1.json")
PIN = "e264bd7e8c0491d268eb27a4212ac2b564f21d55301e4285c0ce28b8bf2b1085"


def settings():
    raw = PLAN.read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN and digest(PROTOCOL.read_bytes().replace(b"\r\n", b"\n")) ==
            "6f9cfe06341cbe69550d87b8c428a76e66bb19740112d9f3aadee99fd02ea26e", "WALK_PROTOCOL")
    return json.loads(raw)


def sequence(views, cfg, sift=None):
    validate_sequence(views)
    plan = settings()["local"]
    require(len(views) <= plan["maxImages"] and len({v.camera_id for v in views}) == len(views)
            and all(v.reference_e is None for v in views), "WALK_LOCAL_IMAGES")
    if sift is None:
        sift = [extract(v, "SIFT", cfg["matching"]["maxFeatures"]) for v in views]
    features = []
    for f, v in zip(sift, views, strict=True):
        require(f.key == v.key and f.method == "SIFT", "WALK_FEATURE_SCOPE")
        start = perf_counter()
        desc = f.desc
        if desc is not None:
            desc = np.sqrt(desc/np.maximum(1.e-8, desc.sum(axis=1, keepdims=True)))
        features.append(replace(f, method=plan["method"], desc=desc, ms=f.ms+1000*(perf_counter()-start)))
    edges = [match_pair(i, j, views, features, cfg["matching"], cfg["selection"]["seed"])
             for i, j in combinations(range(len(views)), 2)]
    return features, edges


def seed_score(edge):
    """Balance spatial distribution and triangulation angle against absolute support."""
    r = edge.report
    return len(edge.pairs)*np.sqrt(r["hullFraction"])*min(r["parallaxDeg"], 15.)


def distribute(connected, views, features, poses, points, indices, cfg, budget):
    """Add corroborating measurements before creating any new points.

    At most one key per camera per landmark. New points compete in a fixed 8x6
    grid on the recently added view to limit domination by a single textured shelf.
    """
    from .sparse_sfm import reproject, MAX_LANDMARKS
    newest = next(reversed(poses))
    rows, proposals = defaultdict(list), []
    known = {(cam, landmark) for (cam, _), landmark in indices.items()}
    grid = np.array([8, 6])/np.asarray(views[newest].gray.shape[::-1])
    for edge in connected:
        a, b = edge.i, edge.j
        require(a in poses and b in poses and newest in (a, b) and edge.relative is not None, "WALK_EDGE")
        p, q = edge.pairs.T
        u, v = features[a].xy[p], features[b].xy[q]
        xyz, front, error, angle = triangulate(views[a], views[b], poses[a], poses[b], u, v)
        for n in np.flatnonzero(front & (error <= cfg["maxReprojectionPx"]) & (angle >= cfg["minParallaxDeg"])):
            first, second = (a, int(p[n])), (b, int(q[n]))
            x, y = indices.get(first), indices.get(second)
            if x is not None and y is not None:
                continue  # No transitive merge of two previously triangulated tracks.
            if x is not None or y is not None:
                key, idx = (first, y) if x is None else (second, x)
                if (key[0], idx) not in known:
                    proposals.append((key, idx))
                continue
            uv = u[n] if newest == a else v[n]
            cell = tuple(np.floor(uv*grid).astype(int))
            merit = min(angle[n], 25.)/(1.+error[n])
            rows[cell].append((merit, first, second, xyz[n]))

    by_camera = defaultdict(list)
    for (cam, key), idx in proposals:
        by_camera[cam].append((key, idx))
    for cam, matches in by_camera.items():
        keys, ids = np.asarray(matches).T
        uv, front = reproject(np.asarray(points)[ids], views[cam].k, poses[cam])
        distance = np.linalg.norm(uv-features[cam].xy[keys], axis=1)
        for i in np.argsort(distance, kind="stable"):
            if front[i] and distance[i] <= cfg["maxReprojectionPx"]:
                key, idx = (cam, int(keys[i])), int(ids[i])
                if key not in indices and (cam, idx) not in known:
                    indices[key] = idx
                    known.add((cam, idx))

    capacity = min(MAX_LANDMARKS, len(points)+budget)
    for group in rows.values():
        group.sort(key=lambda item: item[0])
    while rows and len(points) < capacity:
        for key in list(rows):
            group = rows[key]
            while group and len(points) < capacity:
                _, a, b, xyz = group.pop()
                if a not in indices and b not in indices:
                    indices[a] = indices[b] = len(points)
                    points.append(xyz)
                    break
            if not group:
                del rows[key]
