"""K06. Đồ thị đoạn ngoại tuyến và đặc trưng liên kết tương đối, không phụ thuộc bộ chấm."""
from collections import defaultdict
from dataclasses import dataclass
from math import dist, fsum, isfinite, log1p
from statistics import median

from . import intervals, offline, trajectory

CONFIG = trajectory.Config()
FEATURES = ("seconds", "logFrames", "neighbor", "distance", "normalizedDistance", "drift", "normalizedDrift",
            "speedChange", "meanMotionError", "leftForecast", "rightForecast", "sharedEnd", "sharedMajority",
            "sharedFraction", "sharedAny", "size", "coverage", "minSources", "minViews", "noise",
            "disagreement", "outAdvantage", "inAdvantage", "weakestAdvantage", "bothBest")
MODES = {"binary": False, "rank": False, "rank_memory": True}


def features(mode):
    return FEATURES+("sameParent",) if MODES[mode] else FEATURES


@dataclass(frozen=True, slots=True)
class Model:
    mode: str
    intercept: float
    weights: tuple[float, ...]

    def __post_init__(self):
        if (self.mode not in MODES or len(self.weights) != len(features(self.mode))
                or not all(type(v) in (int, float) and isfinite(v) for v in (self.intercept, *self.weights))):
            raise ValueError("Sai hệ số nối đoạn")

    def value(self, row):
        if len(row) != len(FEATURES)+1 or not all(map(isfinite, row)):
            raise ValueError("Đặc trưng đầu vào không hợp lệ")
        return self.intercept+fsum(w*v for w, v in zip(self.weights, row[:len(self.weights)], strict=True))


@dataclass(frozen=True, slots=True)
class Signal:
    forward: trajectory.Side
    backward: trajectory.Side
    residual: float
    proportion: float
    views: float


def describe(seq, hz):
    a = trajectory.endpoint(seq, hz, CONFIG, tail=False)
    b = trajectory.endpoint(seq, hz, CONFIG, tail=True)
    residual = median(dist(r.xy, tuple(x+v*(r.tick-a.endpoint.tick)/hz for x, v in zip(a.xy, a.velocity)))
                      for r in seq)
    return Signal(a, b, residual, len(seq)/(seq[-1].tick-seq[0].tick+1), median(len(p.sources) for p in seq))


def split(whole, hz, shift):
    if type(hz) is not int or hz < 2 or type(shift) is not int or not 0 <= shift < hz:
        raise ValueError("Pha chia đoạn sai")
    parts = []
    for track in whole:
        bins = defaultdict(list)
        for p in track.points:
            bins[(p.tick+shift)//hz].append(p)
        parts.extend(intervals.Interval(track.parent, tuple(points)) for points in bins.values())
    return sorted(parts, key=lambda p: (p.first, p.last, p.points[0].slot))


def signals(a, b, hz):
    left, right = a.backward, b.forward
    info = intervals.endpoint_features(left, right, hz)
    dt, d, motion = (info[k] for k in ("delay", "distance", "drift"))
    dx = tuple(y-x for x, y in zip(left.xy, right.xy))
    va, vb = (tuple(t*dt for t in v) for v in (left.velocity, right.velocity))
    center = dist(tuple((i+j)*.5 for i, j in zip(va, vb)), dx)
    shared = info["shared"]
    fraction = 2*shared/(len(left.endpoint.tracks)+len(right.endpoint.tracks))
    stable = info["support"]
    disagreement = len({p[0] for p in left.supporters} & {p[0] for p in right.supporters})-stable
    relative, residual = d/(.45+CONFIG.speed*dt), motion/(.45+dt)
    cost = relative+.5*dt+residual
    return cost, (dt, log1p(dt*hz), int(right.endpoint.tick-left.endpoint.tick == 1), d, relative, motion,
                  residual, info["speedChange"], center, dist(va, dx), dist(vb, dx), shared, stable, fraction,
                  int(shared+stable > 0), min(left.length, right.length)/hz, min(a.proportion, b.proportion),
                  min(len(left.supporters), len(right.supporters)), min(a.views, b.views),
                  max(a.residual, b.residual), disagreement)


def advantage(options, opponent, cost):
    # Giới hạn chênh lệch cả khi không có đầu cạnh nào khác trong miền vật lý.
    other = options[0] if options[0][1] != opponent else options[1] if len(options) > 1 else (cost+1., -1)
    return min(1., max(-1., other[0]-cost))


def candidates(parts, hz):
    if type(hz) is not int or hz < 2 or any(a.first > b.first for a, b in zip(parts, parts[1:])):
        raise ValueError("Thứ tự đoạn sai")
    descriptors = [describe(z.points, hz) for z in parts]
    incoming, outgoing, records = defaultdict(list), defaultdict(list), {}
    for i, a in enumerate(parts):
        for j in range(i+1, len(parts)):
            b = parts[j]
            gap = b.first-a.last
            if gap <= 0:
                continue
            if gap > CONFIG.max_gap*hz:
                break
            if dist(a.points[-1].xy, b.points[0].xy) > .45+CONFIG.speed*gap/hz:
                continue
            value, raw = signals(descriptors[i], descriptors[j], hz)
            records[i, j] = value, raw
            outgoing[i].append((value, j))
            incoming[j].append((value, i))
    for mapping in (incoming, outgoing):
        for row in mapping.values():
            row.sort()
    table = {}
    for (i, j), (value, raw) in records.items():
        out = advantage(outgoing[i], j, value)
        inc = advantage(incoming[j], i, value)
        table[i, j] = (*raw, out, inc, min(out, inc), int(min(out, inc) > 0),
                       int(parts[i].parent == parts[j].parent))
    return table


def predict(rows, parts, edges, model):
    values = {ij: model.value(f) for ij, f in edges.items()}
    positive = [(i, j, v) for (i, j), v in values.items() if v > 0]
    pred = offline.path_cover(len(parts), positive)
    allowed = {(i, j) for i, j, _ in positive}
    revised, changes, stats = intervals.apply(rows, parts, range(len(parts)), pred, allowed=allowed)
    stats.update(candidates=len(edges), eligible=len(positive), selected=len(pred), abstain=len(parts)-len(pred),
                 sameParent=sum(parts[i].parent == parts[j].parent for j, i in pred.items()))
    return revised, changes, stats, [[i, j, v, pred.get(j) == i] for (i, j), v in values.items()]
