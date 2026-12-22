"""Đồ thị không gian theo khung với bằng chứng chuyển động từ các đoạn bám cục bộ."""
from collections import deque
from dataclasses import dataclass
from itertools import combinations
from math import dist, hypot, isfinite
from statistics import median

from .observations import Scope, partition
from .partition import Edge, solve
from .geometry import Covariance


@dataclass(frozen=True, slots=True)
class GraphConfig:
    radius: float = .72
    temporal: bool = True
    uncertainty: bool = True
    robust: bool = True
    window: float = 1.
    exact_limit: int = 13

    def __post_init__(self):
        if not all(isfinite(x) and x > 0 for x in (self.radius, self.window)):
            raise ValueError("Sai độ dài cửa sổ hoặc bán kính")
        if type(self.exact_limit) is not int or not 1 <= self.exact_limit <= 18:
            raise ValueError("Giới hạn giải không phù hợp")


@dataclass(frozen=True, slots=True)
class Group:
    members: tuple
    xy: tuple[float, float]
    covariance: Covariance
    spread: float

    @property
    def sources(self):
        return tuple(o.sample.token for o in self.members)

    def point(self):
        return dict(x=self.xy[0], y=self.xy[1], sources=list(map(list, self.sources)))


def fuse(members, *, robust, center=None):
    """Hợp nhất một clique đã kiểm. Lưu cả độ phân tán liên góc, không coi các tia độc lập."""
    if (not members or len({o.sample.camera for o in members}) != len(members)
            or any(o.scope != members[0].scope or o.frame != members[0].frame
                   or o.sample.xy is None for o in members)):
        raise ValueError("Không thể hợp nhất các nguồn mâu thuẫn")
    samples = [o.sample for o in members]
    if center is not None and (robust or len(center) != 2 or not all(map(isfinite, center))):
        raise ValueError("Tâm đối chứng không hợp lệ")
    if center is not None:
        x, y = center
    else:
        norm = sum(s.weight for s in samples)
        x = sum(s.weight*s.xy[0] for s in samples) / norm
        y = sum(s.weight*s.xy[1] for s in samples) / norm
    weights = [s.weight for s in samples]
    if robust and len(members) > 1:
        # IRLS với ảnh hưởng Huber. Thang phạt theo sai số dự kiến, không loại nguồn.
        precision = [s.uncertainty.inverse() for s in samples]
        for _ in range(3):
            xx = xy = yy = u = v = 0.
            for j, (s, a) in enumerate(zip(samples, precision, strict=True)):
                dx, dy = s.xy[0]-x, s.xy[1]-y
                r = s.uncertainty.distance2(dx, dy)**.5
                w = weights[j] = s.weight * min(1., 1.5 / max(1e-9, r))
                xx += w*a.xx
                xy += w*a.xy
                yy += w*a.yy
                l, k = a.apply(*s.xy)
                u += w*l
                v += w*k
            x, y = Covariance(xx, xy, yy).inverse().apply(u, v)
    xx = xy = yy = spread = 0.
    total = sum(weights)
    for w, s in zip(weights, samples, strict=True):
        w /= total
        dx, dy = s.xy[0]-x, s.xy[1]-y
        xx += w*(s.uncertainty.xx + dx*dx)
        xy += w*(s.uncertainty.xy + dx*dy)
        yy += w*(s.uncertainty.yy + dy*dy)
        spread += w*(dx*dx+dy*dy)
    return Group(tuple(members), (x, y), Covariance(xx, xy, yy), spread**.5)


class Graph:
    """Ghi lịch sử tia gốc độc lập với quyết định chọn nhóm."""
    def __init__(self, scope: Scope, config=GraphConfig()):
        self.scope = scope
        self.cfg = config
        self.next_frame = scope.first_frame
        self.window = max(1, round(scope.fps * config.window))
        self.past = deque(maxlen=self.window)
        self.lags = sorted({max(1, round(k*self.window / 5)) for k in range(1, 6)})

    def _edge(self, i, j, a, b):
        x, y = a.sample.xy
        dx, dy = x-b.sample.xy[0], y-b.sample.xy[1]
        d, limit = hypot(dx, dy), self.cfg.radius
        if a.sample.camera == b.sample.camera:
            return Edge(i, j, 0., "same_camera", d)
        if d > (1.5 if self.cfg.uncertainty else 1.) * limit:
            return Edge(i, j, 0., "distance", d)
        risk = (d / limit)**2
        if self.cfg.uncertainty:
            combined = a.sample.uncertainty + b.sample.uncertainty
            # Giữ 3/4 trọng số khoảng cách danh định vì hiệp phương sai chưa kiểm chuẩn.
            risk = .75*risk + .25*combined.distance2(dx, dy)/(2.5**2)
        common = []
        if self.cfg.temporal:
            for lag in self.lags:
                if len(self.past) < lag:
                    break
                prior = self.past[-lag]
                p, q = prior.get(a.track), prior.get(b.track)
                if p is not None and q is not None:
                    u, v = p[0]-q[0], p[1]-q[1]
                    common.append((hypot(u, v), hypot(dx-u, dy-v)))
        if common:
            spatial = median([k[0] for k in common])
            motion = median([k[1] for k in common])
            if len(common) >= 3 and spatial > 1.5*limit:
                return Edge(i, j, 0., "past_separation", d, len(common))
            risk = .55*risk + .30*(spatial/limit)**2 + .15*(motion/limit)**2
        if risk >= 1.:
            return Edge(i, j, 0., "inconsistent", d, len(common))
        return Edge(i, j, 1.-risk, "eligible", d, len(common))

    def step(self, frame, observations, *, cannot=(), must=()):
        if (frame != self.next_frame or any(o.frame != frame or o.scope != self.scope
                                            for o in observations)):
            raise ValueError("Thứ tự khung hoặc phạm vi sai")
        nodes = sorted((o for o in observations if o.sample.xy is not None), key=lambda o: o.sample.token)
        missing = [(o, "outside") for o in observations if o.sample.xy is None]
        lookup = {o.sample.token: i for i, o in enumerate(nodes)}
        available = {o.sample.token for o in observations}
        banned, locked = set(), []
        for constraints, required in ((cannot, False), (must, True)):
            for a, b in constraints:
                if a not in available or b not in available or a == b:
                    raise ValueError("Nguồn ràng buộc không tồn tại hoặc trùng")
                if a not in lookup or b not in lookup:
                    if required:
                        raise ValueError("Không thể bắt buộc ghép nguồn chưa chiếu")
                    # Nguồn đã tạm giữ với lý do outside. Cạnh cấm tự động thỏa.
                    continue
                pair = tuple(sorted((lookup[a], lookup[b])))
                if required:
                    locked.append(pair)
                else:
                    banned.add(pair)
        edges = []
        for i, j in combinations(range(len(nodes)), 2):
            edge = self._edge(i, j, nodes[i], nodes[j])
            if (i, j) in banned:
                edge = Edge(i, j, 0., "conflict", edge.distance)
            edges.append(edge)
        solution = solve(len(nodes), edges, must=locked, limit=self.cfg.exact_limit)
        blocks = [tuple(nodes[i] for i in group) for group in solution.blocks]
        partition(observations, blocks, missing)
        groups = [fuse(b, robust=self.cfg.robust) for b in blocks]
        self.past.append({o.track: o.sample.xy for o in nodes})
        self.next_frame += 1
        return groups, edges, solution
