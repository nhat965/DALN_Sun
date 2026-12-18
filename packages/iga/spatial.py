"""Spatial alternatives for one session. No tracker tokens or appearance cues."""
from dataclasses import dataclass
from typing import Iterable

import numpy as np

from .contracts import Observation, _index, _number, validate_batch

GATE_2D = 9.21  # Experimental squared Mahalanobis threshold from the IGA seed.


@dataclass(frozen=True, slots=True)
class Group:
    """A proposal. Verified denotes clock and geometry eligibility, never identity."""
    obs: tuple[str, ...]
    xy: tuple[float, float] | None
    cov: tuple[float, float, float] | None
    cost: float
    verified: bool


def _matrix(cov):
    xx, xy, yy = cov
    return np.array([[xx, xy], [xy, yy]])


def _distance(delta, covariance):
    """Reject numerically singular covariance even if mathematically admissible."""
    try:
        whitened = np.linalg.solve(np.linalg.cholesky(covariance), delta)
        return float(whitened @ whitened)
    except np.linalg.LinAlgError:
        return float("inf")


def _fuse(keys, points, matrices):
    # Equal-weight covariance intersection handles shared calibration errors.
    # Averaging precisions prevents identical views from multiplying precision.
    try:
        precision = np.linalg.inv(np.stack([matrices[k] for k in keys]))
        cov = np.linalg.inv(precision.mean(axis=0))
        center = cov @ np.mean([p @ points[k] for k, p in zip(keys, precision)], axis=0)
        np.linalg.cholesky(cov)
    except np.linalg.LinAlgError:
        return None
    if not np.isfinite(cov).all() or not np.isfinite(center).all():
        return None
    residuals = [_distance(points[k] - center, matrices[k]) for k in keys]
    if not all(d <= GATE_2D for d in residuals):
        return None
    # Unit cost per proposal plus dimensionless residuals. This is not a probability.
    return Group(keys, tuple(map(float, center)),
                 (float(cov[0, 0]), float(cov[0, 1]), float(cov[1, 1])),
                 1.0 + sum(residuals) / GATE_2D, True)


def _components(neighbors):
    """Connectivity scopes competition only. It never justifies a merge."""
    seen = set()
    for key in neighbors:
        if key in seen or not neighbors[key]:
            continue
        stack = [key]
        component = []
        seen.add(key)
        while stack:
            current = stack.pop()
            component.append(current)
            for other in neighbors[current] - seen:
                seen.add(other)
                stack.append(other)
        yield sorted(component)


def _alternatives(component, neighbors, points, matrices, top_k):
    # Ordered beam of partial partitions. Each step can leave a detection alone
    # or add it to exactly one mutually compatible block. Pruning is approximate.
    beam = [(0., ())]
    cache = {}
    for key in component:
        expanded = []
        for cost, blocks in beam:
            expanded.append((cost + 1., blocks + ((key,),)))
            for i, block in enumerate(blocks):
                if not neighbors[key].issuperset(block):
                    continue
                joined = block + (key,)
                if joined not in cache:
                    cache[joined] = _fuse(joined, points, matrices)
                proposal = cache[joined]
                if proposal is None:
                    continue
                old = 1. if len(block) == 1 else cache[block].cost
                expanded.append((cost - old + proposal.cost, blocks[:i] + (joined,) + blocks[i+1:]))
        beam = sorted(expanded)[:top_k]
    for block in sorted({b for _, blocks in beam for b in blocks if len(b) > 1}):
        yield cache[block]


def groups(obs: Iterable[Observation], *, tolerance_s: float, top_k: int = 4) -> tuple[Group, ...]:
    """Return every singleton and the union of retained spatial partitions.

    Submit a bounded time window. The caller supplies rig-specific tolerance
    in seconds and screens calibration and visibility before assigning XY.
    Overlapping proposals are mutually exclusive inputs to the temporal solver.
    """
    tolerance_s = _number(tolerance_s, "tolerance_s")
    top_k = _index(top_k, "top_k")
    if tolerance_s < 0 or top_k == 0:
        raise ValueError("Require nonnegative time tolerance and positive beam width")
    rows = sorted(validate_batch(obs), key=lambda r: (r.t, r.uid))
    result = [Group((r.uid,), r.xy, r.cov, 1., r.clock_verified and r.xy is not None) for r in rows]
    eligible = [r for r in rows if r.clock_verified and r.xy is not None]
    if len({r.camera for r in eligible}) < 2:
        return tuple(result)
    points = {r.uid: np.asarray(r.xy) for r in eligible}
    matrices = {r.uid: _matrix(r.cov) for r in eligible}
    neighbors = {r.uid: set() for r in eligible}
    with np.errstate(over="ignore", invalid="ignore", divide="ignore"):
        for i, a in enumerate(eligible):
            for j in range(i + 1, len(eligible)):
                b = eligible[j]
                if b.t - a.t > tolerance_s:
                    break
                if a.camera == b.camera:
                    continue
                d = _distance(points[a.uid] - points[b.uid], matrices[a.uid] + matrices[b.uid])
                if d <= GATE_2D:
                    neighbors[a.uid].add(b.uid)
                    neighbors[b.uid].add(a.uid)
        for component in _components(neighbors):
            result.extend(_alternatives(component, neighbors, points, matrices, top_k))
    return tuple(result)
