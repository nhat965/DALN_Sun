"""K02 · Tối ưu quỹ đạo sau khi kết thúc phiên. Không thay số hoặc tọa độ quan sát gốc."""
from collections import Counter
from dataclasses import dataclass
from math import dist, hypot, isfinite, log1p
from statistics import median

import numpy as np
from scipy.optimize import linear_sum_assignment

from .offline import path_cover, smooth
from .observations import unique_frame


@dataclass(frozen=True, slots=True)
class Anchor:
    tick: int
    slot: int
    xy: tuple
    tracks: frozenset
    sources: tuple


@dataclass(frozen=True, slots=True)
class Side:
    endpoint: Anchor
    xy: tuple
    velocity: tuple
    supporters: frozenset
    length: int


@dataclass(frozen=True, slots=True)
class Config:
    max_gap: float = 3.
    speed: float = 2.
    margin: float = .25

    def __post_init__(self):
        if not all(isfinite(v) and v > 0 for v in (self.max_gap, self.speed, self.margin)):
            raise ValueError("Thông số đường đi không hợp lệ")


def anchors(scope, tick, groups):
    observations = [o for g in groups for o in g.members]
    unique_frame(observations)
    if any(o.scope != scope or o.frame != tick or o.sample.xy is None for o in observations):
        raise ValueError("Nguồn sai phiên, chưa chiếu hoặc sai thời gian")
    if any(not g.members or len({o.sample.camera for o in g.members}) != len(g.members) for g in groups):
        raise ValueError("Nguồn rỗng hoặc xung đột camera")
    return tuple(Anchor(tick, i, g.xy, frozenset(o.track for o in g.members), g.sources)
                 for i, g in enumerate(groups))


def adjacent(a, b, hz, cfg):
    """Gán giữa hai khung kề, giữ riêng biên thắng mỗi chiều."""
    n, m = len(a), len(b)
    if not n or not m:
        return {}
    scores = np.full((n, m+n), -1e6)
    for i, left in enumerate(a):
        scores[i, m+i] = 0.
        for j, right in enumerate(b):
            common = len(left.tracks & right.tracks)
            d = dist(left.xy, right.xy)
            bound = (.5 if common else .25) + cfg.speed/hz
            if d >= bound:
                continue
            scores[i, j] = 1.-(d/bound)**2 + 2*common/(len(left.tracks)+len(right.tracks))
    _, match = linear_sum_assignment(scores, maximize=True)
    result = {}
    for i, j in enumerate(match):
        if j < m:
            rival = max([0., *(scores[i, k] for k in range(m) if k != j),
                         *(scores[k, j] for k in range(n) if k != i)])
            result[int(j)] = (i, float(scores[i, j]-rival))
    return result


def segments(sequence, scope, cfg):
    recent, label, continuous = (), {}, {}
    strong, links = [], []
    for tick, frame in enumerate(sequence, scope.first_frame):
        if any(p.tick != tick or p.slot != i or not p.sources for i, p in enumerate(frame)):
            raise ValueError("Sai thứ tự đoạn")
        chosen = adjacent(recent, frame, scope.fps, cfg)
        next_label, next_path = {}, {}
        for j, p in enumerate(frame):
            k, margin = chosen.get(j, (-1, 0.))
            if k == -1:
                next_path[j] = len(links)
                links.append([])
            else:
                next_path[j] = continuous[k]
            links[next_path[j]].append(p)
            if k == -1 or margin < cfg.margin or not (recent[k].tracks & p.tracks):
                next_label[j] = len(strong)
                strong.append([])
            else:
                next_label[j] = label[k]
            strong[next_label[j]].append(p)
        recent, label, continuous = frame, next_label, next_path
    return links, strong


def endpoint(seq, hz, cfg, *, tail):
    side = seq[::-1] if tail else seq
    ref = side[0]
    samples = side[:max(2, round(hz*.5))]
    counts = Counter(z for p in samples for z in p.tracks)
    supporters = frozenset(z for z, n in counts.items() if n*2 >= len(samples))
    velocity = (0., 0.)
    if len(samples) >= 4:
        # Dùng trung vị trên hai nửa, không lấy riêng hai hộp biên dễ nhiễu.
        n = len(samples)//2
        dt = (samples[-n].tick-ref.tick)/hz
        vx, vy = [(median(p.xy[i] for p in samples[-n:])-median(p.xy[i] for p in samples[:n]))/dt
                  for i in (0, 1)]
        factor = max(1., hypot(vx, vy)/cfg.speed)
        velocity = vx/factor, vy/factor
    position = tuple(median(p.xy[i]-velocity[i]*(p.tick-ref.tick)/hz for p in samples[:3]) for i in (0, 1))
    return Side(ref, position, velocity, supporters, len(seq))


def reward(a, b, hz, cfg, *, sources, motion):
    left, right = a.endpoint, b.endpoint
    frames = right.tick-left.tick
    if not 0 < frames <= cfg.max_gap*hz:
        return None
    dt = frames/hz
    d = dist(left.xy, right.xy)
    common = len(left.tracks & right.tracks) if sources else 0
    history = len(a.supporters & b.supporters) if sources else 0
    if d > .55+cfg.speed*dt or (not (common or history) and dt > .75):
        return None
    if dt > 1 and (min(a.length, b.length) < 3 or not history):
        return None
    error = d
    penalty = 0.
    if motion:
        dx, dy = (y-x for x, y in zip(a.xy, b.xy, strict=True))
        projected = tuple(.5*(v+w)*min(.5, dt) for v, w in zip(a.velocity, b.velocity, strict=True))
        error = .30*d + .70*dist((dx, dy), projected)
        if min(a.length, b.length) >= 4:
            penalty = .25*min(2., dist(a.velocity, b.velocity))/max(1., 2*dt)
    basis = .25+min(.8, dt)
    score = (1.1 + .5*min(2, common) + .5*min(2, history) - .30*log1p((frames-1)*15/hz)
             - .55*(error/basis)**2 - .20*d - penalty)
    return score if score > 0 else None


def optimize(seqs, hz, cfg, *, sources, motion):
    starts = [endpoint(seq, hz, cfg, tail=False) for seq in seqs]
    ends = [endpoint(seq, hz, cfg, tail=True) for seq in seqs]
    arcs = []
    for i, end in enumerate(ends):
        for j in range(i+1, len(starts)):
            if starts[j].endpoint.tick - end.endpoint.tick > cfg.max_gap*hz:
                break
            value = reward(end, starts[j], hz, cfg, sources=sources, motion=motion)
            if value is not None:
                arcs.append((i, j, value))
    pred = path_cover(len(seqs), arcs)
    paths, scores = {}, []
    for i, segment in enumerate(seqs):
        if i in pred:
            old = pred[i]
            if seqs[old][-1].tick >= segment[0].tick:
                raise ValueError("Đường đi có chu trình hoặc chồng đoạn")
            paths[i] = paths[old]
        else:
            paths[i] = len(scores)
            scores.append([])
        scores[paths[i]].extend(segment)
    return scores, dict(arcs=len(arcs), matched=len(pred), paths=len(scores))


def rows(seq, paths, scope):
    output = [[None]*len(f) for f in seq]
    for idx, path in enumerate(paths):
        last = -1
        for a in path:
            i, j = a.tick-scope.first_frame, a.slot
            if (a.tick <= last or not 0 <= i < len(seq) or not 0 <= j < len(seq[i])
                    or seq[i][j] != a or output[i][j] is not None):
                raise ValueError("Tái sử dụng điểm hoặc đoạn ngoài phiên")
            output[i][j] = dict(id=f"P{idx}", x=a.xy[0], y=a.xy[1], sources=list(map(list, a.sources)))
            last = a.tick
    if any(p is None for row in output for p in row):
        raise ValueError("Đường đi làm mất điểm")
    return output


def refine(seq, scope, cfg=Config()):
    local, pieces = segments(seq, scope, cfg)
    yield "adjacent", rows(seq, local, scope), dict(paths=len(local), pieces=len(pieces))
    for name, sources, motion in (("spatial", False, False), ("sources", True, False), ("direction", True, True)):
        paths, stats = optimize(pieces, scope.fps, cfg, sources=sources, motion=motion)
        points = rows(seq, paths, scope)
        yield name, points, dict(stats, pieces=len(pieces))
        if motion:
            yield "symmetric", smooth(points, scope.fps), dict(stats, pieces=len(pieces))
