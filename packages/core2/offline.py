"""Hậu xử lý hết phiên. Không nhập mô-đun này từ đường trực tuyến."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from math import dist, exp, isfinite
from statistics import median

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import min_weight_full_bipartite_matching


@dataclass(frozen=True, slots=True)
class Endpoint:
    tick: int
    position: tuple[float, float]
    velocity: tuple[float, float]
    sources: frozenset
    length: int


def endpoint(ordered, hz, reverse=False):
    """Tóm tắt đầu hoặc cuối một đoạn bằng cửa sổ một phía, không sửa thời gian."""
    side = ordered[::-1] if reverse else ordered
    origin = side[0][0]
    window = [p for p in side[:hz] if abs(p[0]-origin) <= hz//2]
    counts = Counter(tuple(z) for _, p in window for z in p["sources"])
    stable = frozenset(z for z, n in counts.items() if n >= min(3, len(window)))
    velocities, coords = [], []
    for axis in ("x", "y"):
        start = median(p[axis] for _, p in window[:3])
        stop = median(p[axis] for _, p in window[-3:])
        dt = (window[-1][0] - origin)/hz
        velocities.append((stop - start)/dt if abs(dt) >= .2 else 0.)
        coords.append(start)
    return Endpoint(origin, tuple(coords), tuple(velocities), stable, len(ordered))


def bridge(a, b, hz, max_gap):
    if not 0 < b.tick-a.tick <= hz*max_gap:
        return None
    shared = len(a.sources & b.sources)
    delta = (b.tick-a.tick)/hz
    d = dist(a.position, b.position)
    if min(a.length, b.length) < 3 or d > min(.50+2*delta, 3.):
        return None
    if not shared and (delta > .6 or d > .45):
        return None
    if not shared and {s[0] for s in a.sources} & {s[0] for s in b.sources}:
        return None
    if shared == 1 and delta > 1. and d > .65:
        return None
    elapsed = min(.4, delta)
    dx = tuple((u+v)*elapsed/2 for u, v in zip(a.velocity, b.velocity, strict=True))
    projected = tuple(p+v for p, v in zip(a.position, dx, strict=True))
    error = dist(projected, b.position)
    # Điểm tương thích không phải xác suất.
    score = 1.05 + min(2., .9*shared) - .5*d - 1.7*error - .35*delta
    if score <= 0:
        return None
    return score


def path_cover(n, arcs):
    """Phủ đường đi trên DAG. Chi phí sinh mới được biểu diễn bằng các cột riêng."""
    if type(n) is not int or n < 0:
        raise ValueError("Số đoạn không hợp lệ")
    left, right, values = [], [], []
    unique = set()
    for i, j, reward in arcs:
        if (type(i) is not int or type(j) is not int or not 0 <= i < j < n or (i, j) in unique
                or isinstance(reward, bool) or not isfinite(reward) or reward <= 0):
            raise ValueError("Cạnh không tiến thời gian, trùng hoặc sai điểm")
        unique.add((i, j))
        left.append(i)
        right.append(j)
        values.append(reward)
    if not values:
        return {}
    # Giữ trọng số dương để ma trận thưa không mất cạnh cực đại khi cộng 1 bị làm tròn.
    base = max(values)
    weights = np.array([2.-v/base for v in values]+[2.]*n, dtype=float)
    graph = coo_matrix((weights, (left+list(range(n)), right+list(range(n, 2*n)))), shape=(n, 2*n)).tocsr()
    rows, cols = min_weight_full_bipartite_matching(graph)
    return {int(j): int(i) for i, j in zip(rows, cols, strict=True) if j < n}


def by_id(rows):
    series = defaultdict(list)
    for t, row in enumerate(rows):
        for p in row:
            seq = series[p["id"]]
            if seq and seq[-1][0] == t:
                raise ValueError("Mã xuất hiện nhiều lần trong khung")
            seq.append((t, p))
    return series


def stitch(rows, hz, max_gap=3.):
    """Nối nguyên các đường có khoảng sống không giao nhau, không điền vị trí lúc mất."""
    if not hz > 0 or not isfinite(max_gap) or max_gap <= 0:
        raise ValueError("Thời gian không hợp lệ")
    series = by_id(rows)
    ids = sorted(series, key=lambda k: (series[k][0][0], k))
    starts = [endpoint(series[k], hz) for k in ids]
    ends = [endpoint(series[k], hz, True) for k in ids]
    arcs = []
    for i, end in enumerate(ends):
        for j in range(i+1, len(ids)):
            if starts[j].tick-end.tick > max_gap*hz:
                break
            reward = bridge(end, starts[j], hz, max_gap)
            if reward is not None:
                arcs.append((i, j, reward))
    predecessor = path_cover(len(ids), arcs)
    mapping, edits = {}, []
    for j, key in enumerate(ids):
        if j in predecessor:
            i = predecessor[j]
            if ends[i].tick >= starts[j].tick:
                raise ValueError("Nối đoạn giao thời gian")
            mapping[key] = mapping[ids[i]]
            edits.append(dict(previous=ids[i], current=key, root=mapping[key],
                              left=ends[i].tick, right=starts[j].tick))
        else:
            mapping[key] = key
    result = [[dict(p, id=mapping[p["id"]]) for p in row] for row in rows]
    by_id(result)
    return result, edits


def smooth(rows, hz, sigma_seconds=.16):
    """Lọc đối xứng theo ID, tách cửa sổ khi gián đoạn. Không thêm mẫu."""
    if not hz > 0 or not isfinite(sigma_seconds) or sigma_seconds <= 0:
        raise ValueError("Thông số cửa sổ không hợp lệ")
    result = [[p.copy() for p in row] for row in rows]
    sigma = max(.5, hz*sigma_seconds)
    width = max(1, round(3*sigma))
    kernel = [exp(-.5*(d/sigma)**2) for d in range(width+1)]
    positions = {(t, p["id"]): p for t, row in enumerate(result) for p in row}
    for gid, series in by_id(rows).items():
        for i, (t, p) in enumerate(series):
            left, right = max(0, i-width), min(len(series), i+width+1)
            sx = sy = total = 0.
            for j in range(left, right):
                k, q = series[j]
                if abs(t-k) != abs(i-j):
                    continue
                weight = kernel[abs(t-k)]
                total += weight
                sx += weight*q["x"]
                sy += weight*q["y"]
            positions[t, gid].update(x=sx/total, y=sy/total)
    return result
