"""Điểm cạnh K03. Chỉ đặc trưng tương đối, không có tên camera, vị trí tuyệt đối hay mã đầu ra."""
from collections import defaultdict
from dataclasses import dataclass, replace
from math import exp, hypot, isfinite, sqrt
from statistics import median

from . import graph, observations, partition


GEOMETRY = ("d", "d2", "standard", "minRadius", "maxRadius", "minScore", "maxScore",
            "minWeight", "maxWeight", "edgeBoxes", "newTracks")
TEMPORAL = ("coexist", "medianDistance", "relativeDrift", "gapToHistory", "movingApart", "stable")
COMPETITION = ("alternate", "bothAlternate", "margin", "rivalMargin", "dominance", "mutual")
SETS = {"space": GEOMETRY, "time": GEOMETRY+TEMPORAL, "rivals": GEOMETRY+TEMPORAL+COMPETITION}


@dataclass(frozen=True, slots=True)
class Model:
    tier: str
    bias: float
    slopes: tuple

    def __post_init__(self):
        if (self.tier not in SETS or len(self.slopes) != len(SETS[self.tier])
                or not all(isfinite(x) for x in (self.bias, *self.slopes))):
            raise ValueError("Sai trọng số cạnh")

    def value(self, features):
        if len(features) != len(SETS["rivals"]):
            raise ValueError("Sai số chiều")
        score = self.bias + sum(a*b for a, b in zip(self.slopes, features))
        if not isfinite(score):
            raise ValueError("Điểm không hữu hạn")
        return score


class Extract(graph.Graph):
    def step(self, frame, data):
        self.features = {}
        self.by_camera = defaultdict(list)
        for o in data:
            if o.sample.xy is not None:
                self.by_camera[o.sample.camera].append(o)
        groups, edges, answer = super().step(frame, data)
        return groups, edges, answer

    def nearest(self, a, b):
        x, y = a.sample.xy
        options = [hypot(x-o.sample.xy[0], y-o.sample.xy[1])
                   for o in self.by_camera[b.sample.camera] if o.track != b.track]
        return min([1.5, *options])

    def _edge(self, i, j, a, b):
        edge = super()._edge(i, j, a, b)
        if not edge.allowed:
            return edge
        p, q = a.sample, b.sample
        x, y = p.xy[0]-q.xy[0], p.xy[1]-q.xy[1]
        covariance = p.uncertainty + q.uncertainty
        d = edge.distance
        radii = sorted([p.uncertainty.radius(), q.uncertainty.radius()])
        def cropped(v):
            left, top, right, bottom = v.box
            return left <= 2 or top <= 2 or right >= self.raster[0]-2 or bottom >= self.raster[1]-2
        basic = (d, d*d, sqrt(covariance.distance2(x, y)), *radii, *sorted([p.score, q.score]),
                 *sorted([p.weight, q.weight]), cropped(p)+cropped(q), int(p.reactivated)+int(q.reactivated))
        common = []
        for lag in self.lags:
            if lag > len(self.past):
                break
            earlier = self.past[-lag]
            u, v = earlier.get(a.track), earlier.get(b.track)
            if u and v:
                i0, j0 = u[0]-v[0], u[1]-v[1]
                common.append((min(2., hypot(i0, j0)), min(2., hypot(i0-x, j0-y))))
        center = median(z[0] for z in common) if common else d
        delta = median(z[1] for z in common) if common else 0.
        trend = (len(common)/len(self.lags), center, delta, abs(center-d), d-center,
                 sum(int(z[0] <= self.cfg.radius) for z in common)/len(self.lags))
        low, high = sorted((self.nearest(a, b), self.nearest(b, a)))
        competitive = (low, high, min(0., low-d), min(0., high-d), d/(low+d+.05), int(d < low))
        self.features[i, j] = basic + trend + competitive
        return edge

    def __init__(self, scope, raster):
        super().__init__(scope)
        if len(raster) != 2 or any(type(v) is not int or v < 5 for v in raster):
            raise ValueError("Sai hồ sơ raster")
        self.raster = tuple(raster)


def nodes(data):
    return sorted((o for o in data if o.sample.xy is not None), key=lambda o: o.sample.token)


def regroup(data, edges, values, *, penalty, cap=13):
    """Giảm mức ủng hộ hoặc chặn cạnh. Không hồi sinh cạnh đã bị loại bởi kiểm tra hình học."""
    indexed = nodes(data)
    revised = []
    for e in edges:
        if e.allowed:
            v = values[e.i, e.j]
            if not isfinite(v):
                raise ValueError("Điểm cạnh không hợp lệ")
            if not penalty and v <= 0:
                e = replace(e, value=0., reason="edge_model")
            else:
                w = 1./(1.+exp(-max(-25., min(25., v))))
                e = replace(e, value=e.value*w)
        revised.append(e)
    best = partition.solve(len(indexed), revised, limit=cap)
    blocks = [[indexed[i] for i in part] for part in best.blocks]
    observations.partition(data, blocks, [(o, "outside") for o in data if o.sample.xy is None])
    return [graph.fuse(row, robust=True) for row in blocks], best, revised
