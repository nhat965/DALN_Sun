"""Bounded synthetic floor probe. Inputs are pre-bucketed in capture seconds.

The caller verifies projection, overlap and rig timing before providing XY.
Only verified observations compete. No output is a final ledger commitment.
"""
from dataclasses import dataclass
from math import isfinite
from time import monotonic

import numpy as np

from .contracts import Observation, validate_batch
from .solver import Hypothesis, margin, solve
from .spatial import GATE_2D, Group, groups


@dataclass(frozen=True)
class Point:
    token: str
    obs: tuple[str, ...]
    t: float
    xy: tuple[float, float]
    cov: tuple[float, float, float]
    margin: float


@dataclass(frozen=True)
class Frame:
    points: tuple[Point, ...]
    unresolved: tuple[str, ...]
    optimal: bool


@dataclass(frozen=True)
class _Track:
    t: float
    state: np.ndarray
    cov: np.ndarray
    observed: tuple[float, float]


def _noise(group: Group):
    xx, xy, yy = group.cov
    return np.array([[xx, xy], [xy, yy]])


def _birth(group, t):
    p = np.eye(4)
    p[:2, :2] = _noise(group)
    return _Track(t, np.array([*group.xy, 0., 0.]), p, group.xy)


def _continue(track, group, t, max_speed, max_gap_s):
    """Constant velocity prediction, acceleration noise and Joseph update."""
    dt = t-track.t
    z = np.asarray(group.xy)
    if not 0 < dt <= max_gap_s or np.linalg.norm(z-track.observed) > max_speed*dt:
        return None
    f = np.eye(4)
    f[:2, 2:] = dt*np.eye(2)
    # Synthetic seeds: independent per-axis acceleration SD 1 m/s².
    g = np.vstack((.5*dt**2*np.eye(2), dt*np.eye(2)))
    pred = f @ track.state
    p = f @ track.cov @ f.T + g @ g.T
    noise = _noise(group)
    innovation = z-pred[:2]
    s = p[:2, :2]+noise
    try:
        residual = np.linalg.solve(np.linalg.cholesky(s), innovation)
        d2 = float(residual @ residual)
        if not d2 <= GATE_2D:
            return None
        gain = np.linalg.solve(s, p[:2, :]).T
    except np.linalg.LinAlgError:
        return None
    u = np.eye(4)
    u[:, :2] -= gain
    cov = u @ p @ u.T + gain @ noise @ gain.T
    state = pred + gain @ innovation
    if not np.isfinite(cov).all() or not np.isfinite(state).all():
        return None
    return _Track(t, state, cov, group.xy), d2/GATE_2D


def _step(rows, memory, serial, *, tolerance_s, top_k, min_margin,
          max_gap_s, max_speed, timeout_s):
    deadline = monotonic()+timeout_s
    penalties = {r.uid: 1.5 for r in rows}
    fallback = Frame((), tuple(sorted(penalties)), False)
    if len(rows) > 64 or len(memory) > 128 or not timeout_s:
        return fallback, serial
    times = {r.uid: r.t for r in rows}
    options = {}
    paths = []
    for group in groups(rows, tolerance_s=tolerance_s, top_k=top_k):
        if not group.verified:
            continue
        t = max(times[k] for k in group.obs)
        # A birth uses the group's unit cost. A continuation saves 0.6
        # units before normalized motion residual. These are synthetic seeds.
        choices = [(None, _birth(group, t), group.cost)]
        for token, track in memory.items():
            candidate = _continue(track, group, t, max_speed, max_gap_s)
            if candidate is not None:
                state, residual = candidate
                choices.append((token, state, group.cost-.6+residual))
        for token, state, price in choices:
            if len(paths) >= 128 or monotonic() >= deadline:
                return fallback, serial
            key = str(len(paths))
            # The decision is a directed prefix-to-exact-group assignment.
            # Re-solving also permits splitting or replacing the spatial group.
            link = (token or "birth", key)
            paths.append(Hypothesis(key, group.obs, price, (link,), token))
            options[key] = (group, state, token, link)
    result = solve(paths, penalties, timeout_s=max(0., deadline-monotonic()))
    if not result.optimal:
        return fallback, serial
    accepted = []
    for key in result.selected:
        group, state, token, link = options[key]
        delta = margin(paths, penalties, result, link, timeout_s=max(0., deadline-monotonic()))
        if delta is None:
            return fallback, serial
        if delta >= min_margin:
            accepted.append((group, state, token, delta))
    if len(memory) + sum(token is None for _, _, token, _ in accepted) > 128:
        return fallback, serial
    # Commit together only after every required counterfactual finished.
    points = []
    for group, state, token, delta in accepted:
        if token is None:
            serial += 1
            token = f"floor-{serial}"
        memory[token] = state
        points.append(Point(token, group.obs, state.t, group.xy, group.cov, delta))
        for uid in group.obs:
            del penalties[uid]
    return Frame(tuple(points), tuple(sorted(penalties)), True), serial


def replay(batches, *, tolerance_s, top_k=4, min_margin=.1, max_gap_s=2.,
           max_speed=3., timeout_s=1.) -> tuple[Frame, ...]:
    """Replay a single session. Optimal only on the retained spatial beam.

    Each batch contains one capture bucket. Returned positions and covariances
    are observations, never extrapolations. Unverified rows cannot advance time.
    The time budget is shared by all solves in a bucket.
    """
    if (type(top_k) is not int or not 1 <= top_k <= 64
            or any(type(x) not in (float, int) or not isfinite(x) or x < 0
                   for x in (tolerance_s, min_margin, max_gap_s, max_speed, timeout_s))
            or not min_margin or not max_gap_s or not max_speed):
        raise ValueError("invalid floor replay configuration")
    memory, serial, frames = {}, 0, []
    session, last, seen = None, -1., set()
    for batch in batches:
        rows: tuple[Observation, ...] = validate_batch(batch)
        if rows:
            session = session or rows[0].session
            if rows[0].session != session or any(r.uid in seen for r in rows):
                raise ValueError("mixed sessions or repeated observation")
            seen.update(r.uid for r in rows)
        times = [r.t for r in rows if r.clock_verified and r.xy is not None]
        if times:
            if min(times) <= last:
                raise ValueError("overlapping or reversed capture buckets")
            last = max(times)
            memory = {k: v for k, v in memory.items() if min(times)-v.t <= max_gap_s}
        frame, serial = _step(rows, memory, serial, tolerance_s=tolerance_s, top_k=top_k,
                              min_margin=min_margin, max_gap_s=max_gap_s,
                              max_speed=max_speed, timeout_s=timeout_s)
        frames.append(frame)
    return tuple(frames)
