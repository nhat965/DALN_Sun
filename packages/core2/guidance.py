"""K01 · Đấu ghép mỗi camera với quỹ đạo trước khi chọn nhóm. Không cần nhãn hoặc đặc trưng người."""
from collections import Counter, defaultdict, deque
from dataclasses import dataclass, replace
from math import hypot, isfinite

import numpy as np
from scipy.optimize import linear_sum_assignment

from . import graph, identity
from .observations import unique_frame
from .partition import Edge


@dataclass(frozen=True)
class Guidance:
    split: bool = True
    assign: bool = True
    strict: bool = True
    margin: float = .25

    def __post_init__(self):
        if (not all(type(v) is bool for v in (self.split, self.assign, self.strict))
                or not isfinite(self.margin) or self.margin <= 0 or (self.strict and not self.assign)):
            raise ValueError("Cấu hình liên kết không nhất quán")


@dataclass(frozen=True, slots=True)
class Hint:
    gid: str
    advantage: float
    distance: float
    history: int


class GuidedGraph(graph.Graph):
    def __init__(self, scope, settings):
        super().__init__(scope)
        self.settings = settings
        self.hints = {}

    def _edge(self, i, j, a, b):
        edge = super()._edge(i, j, a, b)
        if not self.settings.split or not edge.allowed:
            return edge
        left, right = (self.hints.get(o.track) for o in (a, b))
        if (left and right and left.gid != right.gid
                and min(left.advantage, right.advantage) >= self.settings.margin):
            return Edge(i, j, 0., "track_conflict", edge.distance, edge.evidence)
        return edge


class GuidedManager(identity.Manager):
    """Lịch sử theo đoạn liên tục. Tách chủ đủ bằng chứng khỏi lựa chọn tạm thời."""
    def __init__(self, scope, settings):
        super().__init__(scope)
        self.settings = settings
        self.confirmed = deque()
        self.ballots = {}
        self.hints = {}
        self._prepared = None

    def _memory(self, frame):
        while self.confirmed and self.confirmed[0][0] < frame-self.scope.fps:
            self.confirmed.popleft()
        counts = defaultdict(Counter)
        strength = Counter()
        for _, entries in self.confirmed:
            for key, gid in entries:
                counts[key][gid] += 1
            strength.update({v for _, v in entries})
        self.ballots = counts
        return [tr for tr in self.tracks.values() if strength[tr.gid] >= 3 and
                frame-tr.last <= self.cfg.lost_seconds*self.scope.fps]

    def _camera(self, frame, rows, tracks):
        n, m = len(rows), len(tracks)
        if not m:
            return {}
        scores = np.full((n, n+m), -1e6)
        distances = {}
        for i, o in enumerate(rows):
            scores[i, m+i] = 0.
            x, y = o.sample.xy
            history = self.ballots[o.track]
            for j, track in enumerate(tracks):
                dt = (frame-track.last)/self.scope.fps
                u, v = track.predict(dt, self.cfg)
                d = hypot(x-u, y-v)
                cov = track.covariance + o.sample.uncertainty
                scale = min(.72, max(.25, cov.radius(2.)))
                anchors = history[track.gid]
                if d > scale+self.cfg.speed*dt or (not anchors and dt > .25):
                    continue
                displacement = (cov.distance2(x-u, y-v)/(1.+dt*3)**2)**.5
                score = (1.-.45*(d/scale)**2-.12*displacement**2
                         + .55*min(1., anchors/3.)-.55*min(1., (history.total()-anchors)/3.))
                if score > 0:
                    scores[i, j] = score
                    distances[i, j] = d
        _, winners = linear_sum_assignment(scores, maximize=True)
        chosen = {}
        for i, j in enumerate(winners):
            if j >= m:
                continue
            rival = max([0., *(scores[i, k] for k in range(m) if k != j),
                         *(scores[k, j] for k in range(n) if k != i)])
            gid = tracks[j].gid
            key = rows[i].track
            chosen[key] = Hint(gid, float(scores[i, j]-rival), distances[i, j], self.ballots[key][gid])
        return chosen

    def prepare(self, frame, observations):
        if frame != self.frame or any(o.frame != frame or o.scope != self.scope for o in observations):
            raise ValueError("Phiếu sai khung hoặc phạm vi")
        unique_frame(observations)
        self._prepared = frame
        self.hints = {}
        if not self.settings.split and not self.settings.assign:
            return {}
        targets = self._memory(frame)
        cameras = defaultdict(list)
        for o in observations:
            if o.sample.xy is not None:
                cameras[o.sample.camera].append(o)
        for rows in cameras.values():
            self.hints.update(self._camera(frame, sorted(rows, key=lambda o: o.track), targets))
        return self.hints.copy()

    def _candidate(self, t, track, group, votes, owners):
        if not self.settings.assign:
            return super()._candidate(t, track, group, votes, owners)
        gid = track.gid
        selected = [self.hints.get(o.track) for o in group.members]
        strong = [h for h in selected if h and h.advantage >= self.settings.margin]
        guided = sum(h.gid == gid for h in strong)
        rivals = len(strong)-guided
        if rivals and not guided:
            return None
        if self.settings.strict:
            histories = [self.ballots[o.track] for o in group.members]
            established = sum(h[gid] >= 3 and 3*h[gid] >= 2*h.total() for h in histories)
            dt = (t-track.last)/self.scope.fps
            # Không hồi sinh mã cũ từ số local tái sử dụng sau gián đoạn.
            if dt > self.cfg.lost_seconds:
                # Bộ nhớ phiếu chỉ giữ một giây. Nhánh này từ chối khi không còn phiếu.
                return None
            if any(o.sample.reactivated for o in group.members) and not established and not guided:
                return None
            if dt > .25 and not (established and guided):
                return None
            recycled = {o.sample.token for o in group.members if o.start > track.last}
            if recycled:
                # Không thưởng cho số của một đoạn cũ. Chỉ các đoạn liên tục cung cấp bằng chứng ID.
                last, xy, tokens, trusted = track.history[-1]
                track = replace(track, history=deque([(last, xy, tokens-recycled, trusted)]))
                votes = Counter({z: n for z, n in votes.items() if z not in recycled})
                owners = {z: g for z, g in owners.items() if z not in recycled}
        value = super()._candidate(t, track, group, votes, owners)
        if value is None:
            return None
        return value + .75*guided - .75*rivals

    def step(self, frame, groups):
        if self._prepared != frame:
            raise ValueError("Chưa kiểm tra bằng chứng của khung")
        results = super().step(frame, groups)
        trusted = []
        for r in results:
            if r.status == "uncertain" or r.group.spread > .35:
                continue
            for o in r.group.members:
                h = self.hints.get(o.track)
                if not h or h.gid == r.gid:
                    trusted.append((o.track, r.gid))
        self.confirmed.append((frame, trusted))
        if not (self.settings.split or self.settings.assign):
            self.confirmed.clear()
        self._prepared = None
        return results
