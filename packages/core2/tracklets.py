"""Đối chiếu quỹ đạo trong cửa sổ hữu hạn. Tách đường dùng tương lai khỏi đồ thị nhân quả."""
from collections import defaultdict, deque
from dataclasses import dataclass
from itertools import combinations
from math import hypot, isfinite
from statistics import median

from .graph import Graph, GraphConfig, fuse
from .observations import partition, unique_frame
from .partition import Edge, solve


@dataclass(frozen=True, slots=True)
class WindowConfig:
    seconds: float = 1.
    rivals: bool = False
    witnesses: bool = False

    def __post_init__(self):
        if not isfinite(self.seconds) or self.seconds <= 0:
            raise ValueError("Sai độ rộng cửa sổ")


def lookahead(stream, steps):
    """Không đọc quá steps khung phía sau đầu ra hiện tại, không vượt ranh giới luồng."""
    if type(steps) is not int or steps < 0:
        raise ValueError("Sai độ trễ khung")
    pending = deque()
    for packet in stream:
        pending.append(packet)
        if len(pending) > steps:
            yield pending.popleft(), tuple(f[0] for f in pending)
    while pending:
        yield pending.popleft(), tuple(f[0] for f in pending)


def indexed(row):
    xy, by_camera = {}, defaultdict(list)
    for o in row:
        if o.sample.xy is not None:
            xy[o.track] = o.sample.xy
            by_camera[o.sample.camera].append((o.track, o.sample.xy))
    return xy, by_camera


def dual(a, b, locations):
    xy, by_camera = locations
    p, q = xy.get(a), xy.get(b)
    if p is None or q is None:
        return None
    x, y = p[0]-q[0], p[1]-q[1]
    d = hypot(x, y)
    other_a = min((hypot(p[0]-u, p[1]-v) for z, (u, v) in by_camera[b[0]] if z != b), default=float("inf"))
    other_b = min((hypot(q[0]-u, q[1]-v) for z, (u, v) in by_camera[a[0]] if z != a), default=float("inf"))
    return x, y, d, min(other_a, other_b), max(other_a, other_b)


class WindowGraph(Graph):
    def __init__(self, scope, settings):
        super().__init__(scope, GraphConfig(window=settings.seconds))
        self.options = settings

    def pair(self, i, j, a, b, snapshots):
        d = hypot(a.sample.xy[0]-b.sample.xy[0], a.sample.xy[1]-b.sample.xy[1])
        if a.sample.camera == b.sample.camera or d > 1.5*self.cfg.radius:
            return Edge(i, j, 0., "same_camera" if a.sample.camera == b.sample.camera else "distance", d)
        samples = [v for v in (dual(a.track, b.track, snap) for snap in snapshots) if v is not None]
        dx, dy = a.sample.xy[0]-b.sample.xy[0], a.sample.xy[1]-b.sample.xy[1]
        radius = self.cfg.radius
        risk = .75*(d/radius)**2 + .25*(a.sample.uncertainty + b.sample.uncertainty).distance2(dx, dy)/6.25
        if samples:
            sep = median(s[2] for s in samples)
            motion = median(hypot(dx-x, dy-y) for x, y, *_ in samples)
            if len(samples) >= 3 and sep > 1.5*radius:
                return Edge(i, j, 0., "separation", d, len(samples))
            risk = .55*risk + .30*(sep/radius)**2 + .15*(motion/radius)**2
            if self.options.rivals:
                # Đo phần bất lợi so với đối thủ trong cùng trường nhìn.
                loss = median(max(0., d0-min(rival, radius)) if rival < radius else 0.
                              for _, _, d0, rival, _ in samples)
                risk += min(1., len(samples)/3) * (loss/radius)
            if self.options.witnesses and len(samples) >= 3:
                strong = sum(max_rival + .15 < d0 for _, _, d0, _, max_rival in samples)
                distant = sum(d0 > 1.5*radius for _, _, d0, _, _ in samples)
                if 2*strong >= len(samples) or 3*distant >= len(samples):
                    return Edge(i, j, 0., "witness", d, len(samples))
        return Edge(i, j, max(0., 1.-risk), "eligible" if risk < 1 else "inconsistent", d, len(samples))

    def step_window(self, frame, observations, future):
        if (frame != self.next_frame or len(future) > self.window
                or any(o.frame != frame + lag or o.scope != self.scope
                       for lag, row in enumerate((observations, *future)) for o in row)):
            raise ValueError("Sai phạm vi hoặc độ trễ cửa sổ")
        for row in (observations, *future):
            unique_frame(row)
        nodes = sorted((o for o in observations if o.sample.xy is not None), key=lambda o: o.sample.token)
        missing = [(o, "outside") for o in observations if o.sample.xy is None]
        snapshots = [self.past[-lag] for lag in self.lags if lag <= len(self.past)]
        snapshots.extend(indexed(future[lag-1]) for lag in self.lags if lag <= len(future))
        edges = [self.pair(i, j, nodes[i], nodes[j], snapshots) for i, j in combinations(range(len(nodes)), 2)]
        solution = solve(len(nodes), edges, limit=self.cfg.exact_limit)
        blocks = [tuple(nodes[i] for i in part) for part in solution.blocks]
        partition(observations, blocks, missing)
        groups = [fuse(b, robust=True) for b in blocks]
        self.past.append(indexed(nodes))
        self.next_frame += 1
        return groups, edges, solution

    def step(self, *args, **kwargs):
        raise ValueError("Phải cấp cửa sổ rõ ràng cho nhánh có độ trễ")
