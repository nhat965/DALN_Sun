"""K04. Phân hoạch ràng buộc với điểm cặp dương và âm, cạnh thiếu luôn bị cấm."""
from collections import deque
from dataclasses import replace
from functools import lru_cache
from itertools import combinations
from math import isfinite
from statistics import median

from . import graph, link, observations, partition


def indices(mask):
    while mask:
        bit = mask & -mask
        yield bit.bit_length()-1
        mask ^= bit


def exact(mask, compatible, weights):
    """Ghép thành các clique với mọi điểm có dấu. Cho phép mỗi nguồn đứng riêng."""
    def choices(left, current, total):
        if total > 0 or current.bit_count() == 1:
            yield current, total
        # Mở rộng cả khi tổng tạm âm. Nguồn sau có thể làm tổng trở lại dương.
        while left:
            bit = left & -left
            left ^= bit
            v = bit.bit_length()-1
            gain = sum(weights[v][k] for k in indices(current))
            yield from choices(left & compatible[v], current | bit, total+gain)

    @lru_cache(maxsize=None)
    def best(remaining):
        if not remaining:
            return 0., ()
        bit = remaining & -remaining
        score, result = -1., ()
        for part, value in choices(remaining & compatible[bit.bit_length()-1], bit, 0.):
            other, blocks = best(remaining ^ part)
            if value+other > score:
                score, result = value+other, (part, *blocks)
        return score, result

    solution = best(mask)[1]
    best.cache_clear()
    return solution


def approximate(mask, compatible, weights):
    """Ghép cặp nhóm có lợi nhất, kiểm mọi cạnh cấm và tổng tăng trên cả hai nhóm."""
    parts = [1 << i for i in indices(mask)]
    while True:
        pair, gain = None, 0.
        for i, j in combinations(range(len(parts)), 2):
            left, right = parts[i], parts[j]
            if any(compatible[u] & right != right for u in indices(left)):
                continue
            score = sum(weights[u][v] for u in indices(left) for v in indices(right))
            if score > gain:
                pair, gain = (i, j), score
        if not pair:
            return tuple(parts)
        i, j = pair
        parts[i] |= parts.pop(j)


def solve(n, edges, *, limit=13):
    """Tách thành phần dương vì cạnh không dương giữa hai khối không thể tăng mục tiêu."""
    if type(n) is not int or n < 0 or type(limit) is not int or not 1 <= limit <= 18:
        raise ValueError("Kích thước không hợp lệ")
    positive, compatible, weights = [0]*n, [0]*n, [{} for _ in range(n)]
    seen = set()
    for e in edges:
        i, j, v = e.i, e.j, e.value
        if (type(i) is not int or type(j) is not int or not 0 <= i < j < n or (i, j) in seen
                or not isfinite(v) or not isfinite(e.distance) or e.distance < 0):
            raise ValueError("Cạnh sai hoặc trùng")
        seen.add((i, j))
        if not e.allowed:
            continue
        compatible[i] |= 1 << j
        compatible[j] |= 1 << i
        weights[i][j] = weights[j][i] = v
        if v > 0:
            positive[i] |= 1 << j
            positive[j] |= 1 << i
    left = (1 << n)-1
    blocks, largest, fallback = [], 0, 0
    while left:
        component = fringe = left & -left
        while fringe:
            more = 0
            for v in indices(fringe):
                more |= positive[v]
            fringe = more & ~component
            component |= fringe
        left ^= component
        size = component.bit_count()
        largest = max(largest, size)
        if all((positive[i] | (1 << i)) & component == component for i in indices(component)):
            parts = (component,)
        elif size <= limit:
            parts = exact(component, compatible, weights)
        else:
            parts = approximate(component, compatible, weights)
            fallback += 1
        blocks.extend(tuple(indices(p)) for p in parts)
    objective = sum(weights[i][j] for b in blocks for i, j in combinations(b, 2))
    return partition.Solution(tuple(sorted(blocks)), objective, fallback, largest)


class Evidence:
    """Mỗi khung dùng riêng chứng cứ thô. Không lặp dự đoán thành chứng cứ tương lai."""
    def __init__(self, scope, lags=()):
        if any(type(i) is not int or i <= 0 for i in lags) or len(lags) != len(set(lags)):
            raise ValueError("Độ trễ không hợp lệ")
        self.lags = tuple(sorted(lags))
        self.past = deque(maxlen=max(self.lags, default=0))
        self.scope = scope
        self.frame = scope.first_frame

    def step(self, t, data, edges, scores):
        if t != self.frame or type(t) is not int or any(o.frame != t or o.scope != self.scope for o in data):
            raise ValueError("Sai thứ tự hoặc phạm vi")
        nodes = link.nodes(data)
        observations.unique_frame(data)
        if set(scores) != {(e.i, e.j) for e in edges if e.allowed}:
            raise ValueError("Thiếu điểm hoặc hồi sinh cạnh cấm")
        revised, current = [], {}
        for e in edges:
            if (type(e.i) is not int or type(e.j) is not int or not 0 <= e.i < e.j < len(nodes)):
                raise ValueError("Chỉ số cạnh sai")
            if not e.allowed:
                revised.append(e)
                continue
            a, b = nodes[e.i].track, nodes[e.j].track
            if a[0] == b[0]:
                raise ValueError("Cạnh cùng camera")
            key = a, b
            raw = scores[e.i, e.j]
            if not isfinite(raw):
                raise ValueError("Điểm cạnh không hữu hạn")
            current[key] = raw
            past = [self.past[-lag][key] for lag in self.lags if lag <= len(self.past) and key in self.past[-lag]]
            revised.append(replace(e, value=median([raw, *past]), evidence=len(past)))
        answer = solve(len(nodes), revised)
        blocks = [[nodes[i] for i in part] for part in answer.blocks]
        observations.partition(data, blocks, [(o, "outside") for o in data if o.sample.xy is None])
        groups = [graph.fuse(b, robust=True) for b in blocks]
        self.past.append(current)
        self.frame += 1
        return groups, answer, revised
