"""Bộ quản lý mã theo phiên, chỉ đọc hiện tại và quá khứ."""
from collections import Counter, deque
from dataclasses import dataclass, field
from math import hypot, isfinite

import numpy as np
from scipy.optimize import linear_sum_assignment

from .graph import Group
from .observations import Scope, unique_frame


@dataclass(frozen=True, slots=True)
class IdentityConfig:
    speed: float = 2.0
    lost_seconds: float = 1.
    dormant_seconds: float = 10.
    ownership: bool = True
    velocity: bool = True
    gallery: bool = False

    def __post_init__(self):
        if (not all(map(isfinite, (self.speed, self.lost_seconds, self.dormant_seconds)))
                or self.speed <= 0 or not 0 < self.lost_seconds <= self.dormant_seconds):
            raise ValueError("Thông số vận tốc hoặc vòng đời sai")


@dataclass(frozen=True, slots=True)
class Decision:
    gid: str
    group: Group
    filtered: tuple[float, float]
    action: str
    status: str
    margin: float | None
    alternatives: tuple[tuple[str, float], ...]
    competitors: tuple[tuple[int, float], ...] = ()

    def point(self, smoothed=False):
        p = self.group.point()
        if smoothed:
            p["x"], p["y"] = self.filtered
        p["id"] = self.gid
        return p


@dataclass(slots=True)
class Track:
    gid: str
    last: int
    xy: tuple[float, float]
    velocity: tuple[float, float]
    covariance: object
    history: deque = field(default_factory=deque)
    cameras: deque = field(default_factory=lambda: deque(maxlen=30))
    gallery: deque = field(default_factory=lambda: deque(maxlen=6))
    status: str = "tentative"
    alternatives: tuple = ()
    anchors: frozenset = frozenset()
    quarantined: bool = False

    def predict(self, dt, config):
        scale = min(.4, dt) if config.velocity else 0.
        return self.xy[0]+self.velocity[0]*scale, self.xy[1]+self.velocity[1]*scale

    def support(self, tick, hz):
        # Tách lịch sử đã được xác nhận khỏi nhóm có chủ nguồn còn mâu thuẫn.
        evidence = Counter()
        for t, _, tokens, trusted in reversed(self.history):
            if t < tick-hz:
                break
            if trusted:
                evidence.update(tokens)
        return evidence


class Manager:
    """Không có bộ nhớ toàn tiến trình. Phải tạo phiên mới để đổi phạm vi."""
    def __init__(self, scope: Scope, config=IdentityConfig()):
        self.scope = scope
        self.cfg = config
        self.frame = scope.first_frame
        self.tracks = {}
        self.issued = 0
        self.lifecycle = Counter()
        self._owners = {}

    def _keys(self, group):
        return group.sources

    def _candidate(self, t, track, group, votes, owners):
        dt = (t-track.last)/self.scope.fps
        x, y = track.predict(dt, self.cfg)
        dx, dy = group.xy[0]-x, group.xy[1]-y
        residual = hypot(dx, dy)
        cov = group.covariance + track.covariance
        scale = min(.70, max(.25, cov.radius(1.75)))
        if residual > scale + self.cfg.speed*dt:
            return None
        _, _, previous, _ = track.history[-1]
        keys = self._keys(group)
        shared = len(previous.intersection(keys))
        established = sum(min(1., votes[z]/3) for z in keys)
        owned = sum(owners.get(z) == track.gid for z in keys)
        contested = sum(z in owners and owners[z] != track.gid for z in keys)
        if dt > self.cfg.lost_seconds:
            # Phục hồi mã ngủ cần cả nguồn cục bộ và quãng đường khả thi.
            if not shared or residual > min(3., scale + dt) or contested:
                return None
        if not shared and not owned and dt > min(.5, self.cfg.lost_seconds):
            return None
        if not shared and not established and not owned and (residual > min(.45, .22+dt)
                                                            or contested or dt > .25):
            return None
        if self.cfg.ownership and contested and not (shared or owned):
            return None
        similarity = (2*shared)/(len(previous)+len(group.members))
        penalty = min(2.5, cov.distance2(dx, dy)**.5 / (1.+3.*dt))
        cost = (1.25*similarity + .45*shared + .40*established + .80 - .48*penalty
                - .70*residual - .26*min(3., dt))
        if self.cfg.ownership:
            cost += .65*owned - .6*contested
        if cost <= 0:
            return None
        return cost

    def _advance(self, track, t, g, margin, alternatives, owners, competitors):
        if track is None:
            gid = f"S{self.issued}"
            self.issued += 1
            track = Track(gid, t, g.xy, (0., 0.), g.covariance)
            self.tracks[gid] = track
            action = "new"
        else:
            action = "continue" if t == track.last+1 else "reappeared"
            dt = (t-track.last)/self.scope.fps
            pred = track.predict(dt, self.cfg)
            gain = 1. if dt >= .4 else min(.75, max(.24, 1.-.6**(dt*self.scope.fps)))
            pos = tuple(a+gain*(b-a) for a, b in zip(pred, g.xy, strict=True))
            vx, vy = ((pos[0]-track.xy[0])/dt, (pos[1]-track.xy[1])/dt)
            speed = max(1., hypot(vx, vy)/self.cfg.speed)
            track.velocity = ((.75*track.velocity[0]+.25*vx/speed),
                              (.75*track.velocity[1]+.25*vy/speed)) if dt < .4 else (0., 0.)
            track.xy = pos
            track.last = t
            track.covariance = g.covariance
        # Không cập nhật chủ nguồn hay đặc trưng từ giả thuyết mâu thuẫn.
        keys = self._keys(g)
        conflict = any(owners.get(z, track.gid) != track.gid for z in keys)
        unclear = conflict or (margin is not None and margin < .25)
        trusted = not unclear and g.spread <= .35
        track.status = "uncertain" if unclear else ("active" if track.history else "tentative")
        track.history.append((t, g.xy, frozenset(keys), trusted))
        while track.history[0][0] < t-self.scope.fps:
            track.history.popleft()
        cams = tuple(sorted(c for c, _ in g.sources))
        if not track.cameras or track.cameras[-1][1] != cams:
            track.cameras.append((t, cams))
        track.alternatives = alternatives
        if self.cfg.gallery:
            # Chỉ hai tracklet liên tục đã biết từ trước mới giải được một lần lẫn nguồn.
            current = frozenset(o.track for o in g.members)
            confirmation = len(current & track.anchors) >= 2
            if not trusted or action == "reappeared" or alternatives or competitors:
                track.quarantined = True
            elif confirmation:
                track.quarantined = False
            if trusted and not track.quarantined:
                if confirmation and track.status == "active":
                    for o in g.members:
                        if o.track in track.anchors and o.sample.embedding is not None and o.sample.score >= .8:
                            track.gallery.append((t, o.sample.camera, o.sample.embedding))
                track.anchors = current
        self.lifecycle[action] += 1
        self.lifecycle["uncertain"] += int(unclear)
        return Decision(track.gid, g, track.xy, action, track.status, margin, alternatives, competitors)

    def step(self, frame, groups):
        if type(frame) is not int or frame != self.frame:
            raise ValueError("Sai thứ tự khung")
        unique_frame([o for g in groups for o in g.members])
        for group in groups:
            if not group.members or len({c for c, _ in group.sources}) != len(group.members):
                raise ValueError("Nhóm rỗng hoặc cùng camera")
            for o in group.members:
                if (o.frame != frame or o.scope != self.scope
                        or o.sample.xy is None or (o.sample.embedding is not None and not self.cfg.gallery)):
                    raise ValueError("Lệch nguồn, sai phạm vi hay chính sách đặc trưng")
        for gid, track in list(self.tracks.items()):
            if frame-track.last > self.cfg.dormant_seconds*self.scope.fps:
                del self.tracks[gid]
                self.lifecycle["expired"] += 1
        tracks = list(self.tracks.values())
        history = [v.support(frame, self.scope.fps) for v in tracks]
        ballots = {}
        if self.cfg.ownership:
            for track, counts in zip(tracks, history, strict=True):
                for z, n in counts.items():
                    ballots.setdefault(z, Counter())[track.gid] = n
        owners = {}
        for z, counts in ballots.items():
            winner, n = counts.most_common(1)[0]
            if n >= 3 and 3*n >= 2*sum(counts.values()):
                owners[z] = winner
        self._owners = owners
        m, n = len(tracks), len(groups)
        scores = np.full((n, m+n), -1e6)
        candidates = [[] for _ in groups]
        for i, g in enumerate(groups):
            scores[i, m+i] = 0.
            for j, track in enumerate(tracks):
                value = self._candidate(frame, track, g, history[j], owners)
                if value is not None:
                    candidates[i].append((track.gid, value))
                    scores[i, j] = value
        _, choices = linear_sum_assignment(scores, maximize=True)
        result = []
        for i, j in enumerate(choices):
            track = tracks[j] if j < m else None
            rivals = sorted(((k, v) for k, v in candidates[i] if not track or k != track.gid),
                            key=lambda a: (-a[1], a[0]))[:3]
            other = max([0., *(v for _, v in rivals),
                         *(scores[u, j] for u in range(n) if u != i)]) if j < m else 0.
            margin = float(scores[i, j]-other) if track else (0. if rivals else None)
            competing = sorted(((k, float(scores[k, j])) for k in range(n)
                                if k != i and j < m and scores[k, j] > 0), key=lambda p: (-p[1], p[0]))[:3]
            result.append(self._advance(track, frame, groups[i], margin, tuple(rivals), owners, tuple(competing)))
        for tr in tracks:
            if tr.last < frame:
                tr.status = ("lost" if frame-tr.last <= self.cfg.lost_seconds*self.scope.fps else "dormant")
                self.lifecycle[tr.status] += 1
        self.frame += 1
        return tuple(result)
