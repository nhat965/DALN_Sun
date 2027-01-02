"""Image-only multi-seed SfM with affine RootSIFT. No secondary eyes or reference pose."""
from __future__ import annotations

from collections import defaultdict
from itertools import combinations, product
from time import perf_counter
import json

import numpy as np

from .capture import PROTOCOL, require, validate_sequence
from .multiview import Features, mutual, match_pair
from .rig_matching import affine_bank, unique_votes, votes

IMAGE_STUDY = PROTOCOL.with_name("spatial-site03-image-only-v1.json")


def settings():
    return json.loads(IMAGE_STUDY.read_bytes())["candidate"]


def raw_controls(features, ratio):
    """Before any RANSAC rejection. Used only for exclusion in the study."""
    pairs = {}
    for i, j in combinations(range(len(features)), 2):
        a, b = features[i], features[j]
        match = mutual(a.desc, b.desc, ratio)
        pairs[i, j] = np.hstack((a.xy[match[:, 0]], b.xy[match[:, 1]]))
    return pairs


class Endpoints:
    """Quantize to a previously accepted location, without transitive clustering drift."""
    def __init__(self, radius):
        self.radius = radius
        self.points = []
        self.cells = defaultdict(list)

    def add(self, p):
        x, y = np.floor(p/self.radius).astype(int)
        candidates = []
        for u, v in product(range(x-1, x+2), range(y-1, y+2)):
            for i in self.cells.get((u, v), ()):
                diff = p-self.points[i]
                dist2 = diff @ diff
                if dist2 <= self.radius**2:
                    candidates.append((dist2, i))
        if candidates:
            return min(candidates)[1]
        key = len(self.points)
        self.cells[x, y].append(key)
        self.points.append(p)
        return key


def index_matches(views, xy, times, cfg):
    """Only link tracks in the original view, never in a descriptor warp."""
    stores = [Endpoints(cfg["joinRadiusPx"]) for _ in views]
    indexed = {}
    for (i, j), coords in xy.items():
        require(0 <= i < j < len(views) and coords.ndim == 2 and coords.shape[1] == 4 and
                len(coords) <= cfg["maxPairEndpoints"] and np.isfinite(coords).all(), "PAIR_RANGE")
        left, right, rows = set(), set(), []
        for point in coords:
            a, b = stores[i].add(point[:2]), stores[j].add(point[2:])
            if a not in left and b not in right:
                rows.append((a, b))
                left.add(a)
                right.add(b)
        indexed[i, j] = np.asarray(rows, np.int32).reshape(-1, 2)
    features = [Features(view.key, cfg["method"], np.asarray(store.points).reshape(-1, 2), None, t)
                for view, store, t in zip(views, stores, times, strict=True)]
    return features, indexed


def affine_sequence(views, parent, cfg):
    validate_sequence(views)
    require(len(views) <= 20 and all(v.reference_e is None for v in views), "IMAGE_ONLY_MAX_20")
    banks, times, xy, costs = [], [], {}, {}
    for view in views:
        begin = perf_counter()
        banks.append(list(affine_bank(view, cfg)))
        times.append(1000*(perf_counter()-begin))
    for i, j in combinations(range(len(views)), 2):
        begin = perf_counter()
        matches = [m for a, b in product(banks[i], banks[j]) for m in votes(a, b, cfg["ratio"])]
        xy[i, j] = unique_votes(matches, cfg["minControlSeparationPx"])[:cfg["maxPairEndpoints"]]
        costs[i, j] = 1000*(perf_counter()-begin)
    features, indexed = index_matches(views, xy, times, cfg)
    edges = []
    for (i, j), matches in indexed.items():
        e = match_pair(i, j, views, features, parent["matching"], parent["selection"]["seed"], matches=matches)
        e.report["matchingMs"] += costs[i, j]
        edges.append(e)
        # Include both original and merged endpoints when isolating the check samples.
        merged = np.hstack((features[i].xy[matches[:, 0]], features[j].xy[matches[:, 1]]))
        xy[i, j] = np.vstack((xy[i, j], merged))
    return features, edges, xy
