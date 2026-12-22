"""K07. Đổi đường qua mặt cắt bằng gán hai phía, chỉ sau khi kết thúc phiên."""
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from math import dist, isfinite, sqrt

import numpy as np
from scipy.optimize import linear_sum_assignment


@dataclass(frozen=True, slots=True)
class Config:
    horizon: int = 3
    speed: float = 2.
    slack: float = .45
    cycles: int = 2
    scale: int = 10000
    allow_cut: bool = False

    def __post_init__(self):
        if (type(self.allow_cut) is not bool
                or any(type(x) is not int or x <= 0 for x in (self.horizon, self.cycles, self.scale))
                or not all(isfinite(x) and x > 0 for x in (self.speed, self.slack))):
            raise ValueError("Cấu hình tối ưu đường sai")


def closest(shared):
    if not shared:
        return None
    best = shared.most_common(2)
    return best[0][0] if len(best) < 2 or best[0][1] > best[1][1] else None


def owners(frame):
    index, seen = {}, set()
    for j, p in enumerate(frame):
        if not p["id"] or p["id"] in seen or not p["sources"]:
            raise ValueError("Hàng trống hoặc trùng ID")
        seen.add(p["id"])
        cams = set()
        for camera, local in p["sources"]:
            token = camera, local
            if token in index or camera in cams:
                raise ValueError("Lặp nguồn hoặc góc")
            index[token] = j
            cams.add(camera)
    return index


def align(frame, other):
    """Đối chiếu chỉ qua khóa nguồn cùng khung, không theo số ID hay nhãn."""
    left, right = owners(frame), owners(other)
    ahead, back = defaultdict(Counter), defaultdict(Counter)
    for key in left.keys() & right.keys():
        i, j = left[key], right[key]
        ahead[i][j] += 1
        back[j][i] += 1
    mapping = {}
    for i, row in ahead.items():
        j = closest(row)
        if j is not None and closest(back[j]) == i:
            mapping[i] = other[j]["id"]
    return mapping


def feasible(a, b, hz, cfg):
    dt = abs(b.tick-a.tick)/hz
    return 0 < dt <= cfg.horizon and dist(a.xy, b.xy) <= cfg.slack+cfg.speed*dt


def observations(rows, whole, peers):
    points = [[None]*len(f) for f in rows]
    for part in whole:
        for z in part.points:
            if points[z.tick][z.slot] is not None or rows[z.tick][z.slot]["id"] != part.parent:
                raise ValueError("Sai gốc đoạn")
            points[z.tick][z.slot] = z
    if any(None in f for f in points) or any(len(other) != len(rows) for other in peers):
        raise ValueError("Thiếu quan sát hoặc không cùng trục thời gian")
    if any(p.xy != (rows[t][i]["x"], rows[t][i]["y"])
           or p.sources != tuple(map(tuple, rows[t][i]["sources"]))
           for t, f in enumerate(points) for i, p in enumerate(f)):
        raise ValueError("Điểm và nguồn khác đầu vào")
    ballots, groups, nodes, parent = [], [], [], []
    for t, frame in enumerate(rows):
        if not peers:
            owners(frame)
        choices = [align(frame, other[t]) for other in peers]
        groups.append(list(range(len(nodes), len(nodes)+len(frame))))
        for i, p in enumerate(frame):
            ballots.append(tuple(q.get(i) for q in choices))
            parent.append(p["id"])
            nodes.append(points[t][i])
    return groups, nodes, parent, ballots


def graph(groups, nodes, parent, ballots, hz, cfg=Config(), *, adjacent=False):
    """Lợi ích khi hai đỉnh thuộc cùng đường. ID nhánh phụ chỉ so trong cùng kênh."""
    if type(hz) is not int or hz < 2 or not len(nodes) == len(parent) == len(ballots):
        raise ValueError("Sai số quan sát hoặc đồng hồ")
    lags = [1] if adjacent else sorted({1, 2, 4, 8, hz, 2*hz, cfg.horizon*hz})
    edges = []
    for t, row in enumerate(groups):
        for lag in lags:
            if t+lag >= len(groups) or lag > cfg.horizon*hz:
                break
            near = cfg.slack+cfg.speed*lag/hz
            for i in row:
                a = nodes[i]
                for j in groups[t+lag]:
                    b = nodes[j]
                    distance = dist(a.xy, b.xy)
                    if distance > near:
                        continue
                    common = 2*len(a.tracks & b.tracks)/(len(a.tracks)+len(b.tracks))
                    overlap = sum(x is not None and x == y for x, y in zip(ballots[i], ballots[j], strict=True))
                    votes = overlap/max(len(ballots[i]), 1)
                    origin = int(lag == 1 and parent[i] == parent[j])
                    if not (origin or common or votes):
                        continue
                    motion = 1.-(distance/near)**2
                    score = (common + votes + .5*origin)*(.5+.5*motion)/sqrt(lag)
                    edges.append((i, j, max(1, round(score*cfg.scale))))
    return edges


def objective(labels, edges):
    return sum(w for i, j, w in edges if labels[i] == labels[j])


def matching(cross, tails, front, continuation, nodes, hz, cfg):
    """Gán tùy chọn. Hệ số n+1 giữ ưu tiên tuyệt đối cho tổng điểm chính."""
    proposed = {}
    old = 0
    for (a, b), weight in cross.items():
        if continuation.get(b) == a:
            old += weight
            proposed[a, b] = weight
        elif feasible(nodes[tails[a]], nodes[front[b][0]], hz, cfg):
            proposed[a, b] = weight
    if not proposed or sum(proposed.values()) == old:
        return {}, 0
    # K07 bảo vệ cặp cũ vượt rào. K09 được phép cắt, vẫn chỉ tạo cạnh mới hợp lệ.
    reserved_left, reserved_right = set(), set()
    for b, a in continuation.items():
        if not cfg.allow_cut and not feasible(nodes[tails[a]], nodes[front[b][0]], hz, cfg):
            reserved_left.add(a)
            reserved_right.add(b)
    free = {(a, b): v for (a, b), v in proposed.items() if a not in reserved_left and b not in reserved_right}
    if not free:
        return {}, 0
    active = {b for _, b in free}
    prefixes = {a for a, _ in free}
    # Gồm cả đầu đang ghép mà trọng số đúng bằng 0 để tránh cắt vô cớ.
    for b, a in continuation.items():
        if b in active or a in prefixes:
            free.setdefault((a, b), 0)
    left = {v: i for i, v in enumerate(sorted({a for a, _ in free}))}
    right = {v: i for i, v in enumerate(sorted({b for _, b in free}))}
    keys = tuple(right)
    scale = len(left)+1
    costs = np.zeros((len(left), len(right)+len(left)), dtype=np.int64)
    current = 0
    for (a, b), w in free.items():
        keep = int(continuation.get(b) == a)
        current += w*keep
        costs[left[a], right[b]] = scale*w+keep
    _, solution = linear_sum_assignment(costs, maximize=True)
    chosen, gain = {}, -current
    for a, j in zip(left, solution, strict=True):
        if j < len(keys) and costs[left[a], j] > 0:
            b = keys[j]
            chosen[b] = a
            gain += free[a, b]
    if gain < 0:
        raise ArithmeticError("Nghiệm kém hơn gán hiện tại")
    if not gain:
        return {}, 0
    for b in right:
        continuation.pop(b, None)
    continuation.update(chosen)
    if len(set(continuation.values())) != len(continuation):
        raise ArithmeticError("Một tiền tố nối nhiều hậu tố")
    return chosen, gain


def schedule(gains, distance):
    """Chọn tập biên có tổng lợi ích lớn, tránh lấy thay đổi nhỏ trước điểm giao cắt."""
    if type(distance) is not int or distance < 1 or any(x < 0 for x in gains):
        raise ValueError("Khoảng hoặc lợi ích sai")
    value, use = [0], []
    for t, gain in enumerate(gains):
        case = gain+value[max(0, t+1-distance)]
        use.append(case > value[-1])
        value.append(max(value[-1], case))
    t = len(gains)-1
    chosen = set()
    while t >= 0:
        if use[t]:
            chosen.add(t)
            t -= distance
        else:
            t -= 1
    return chosen


def sweep(groups, nodes, labels, edges, hz, cfg, reverse, *, selected=None):
    """Quét một lượt. Lưu ma trận trọng số băng qua ranh giới đang xét."""
    near = [[] for _ in nodes]
    for i, j, weight in edges:
        if not 0 <= i < j < len(nodes) or nodes[i].tick == nodes[j].tick or type(weight) is not int or weight <= 0:
            raise ValueError("Cạnh không hợp lệ")
        near[i].append((j, weight))
        near[j].append((i, weight))
    stream = groups[::-1] if reverse else groups
    front = defaultdict(deque)
    for frame in stream:
        if len({labels[i] for i in frame}) != len(frame):
            raise ValueError("Mã trùng trong một khung")
        for i in frame:
            front[labels[i]].append(i)
    tails, continuation, cross, moves = {}, {}, {}, []
    result = [-1]*len(labels)
    issued = 0
    gains = [0]*len(groups)
    for frame in stream:
        if not frame:
            continue
        tick = nodes[frame[0]].tick
        if selected is None:
            _, gains[tick] = matching(cross, tails, front, dict(continuation), nodes, hz, cfg)
        elif tick in selected:
            _, gain = matching(cross, tails, front, continuation, nodes, hz, cfg)
            if gain:
                moves.append((tick, gain))
        for i in frame:
            b = labels[i]
            if b not in continuation:
                continuation[b] = issued
                issued += 1
            a = result[i] = continuation[b]
            tails[a] = i
            if front[b].popleft() != i:
                raise ValueError("Sai thứ tự khung")
            if not front[b]:
                del continuation[b]
            for j, weight in near[i]:
                if result[j] < 0:
                    key = a, labels[j]
                    cross[key] = cross.get(key, 0)+weight
                else:
                    key = result[j], b
                    cross[key] -= weight
                    if not cross[key]:
                        del cross[key]
    if (cross or continuation or -1 in result
            or objective(result, edges)-objective(labels, edges) != sum(g for _, g in moves)):
        raise ArithmeticError("Không bảo toàn hàm mục tiêu")
    if selected is None:
        horizon = max((abs(nodes[j].tick-nodes[i].tick) for i, j, _ in edges), default=1)
        targets = schedule(gains, horizon)
        if targets:
            return sweep(groups, nodes, labels, edges, hz, cfg, reverse, selected=targets)
    return result, moves


def canonical(names):
    table = {}
    return [table.setdefault(x, len(table)) for x in names]


def refine(rows, whole, peers, hz, *, adjacent=False, reverse_first=False, cfg=Config()):
    frame, nodes, parent, hints = observations(rows, whole, peers)
    current = canonical(parent)
    graph_edges = graph(frame, nodes, parent, hints, hz, cfg, adjacent=adjacent)
    start = objective(current, graph_edges)
    moves = []
    for _ in range(cfg.cycles):
        gain = 0
        for reverse in (reverse_first, not reverse_first):
            current, events = sweep(frame, nodes, current, graph_edges, hz, cfg, reverse)
            moves.append(dict(reverse=reverse, events=events))
            gain += sum(delta for _, delta in events)
        if not gain:
            break
    current = canonical(current)
    revised, last = [], {}
    for row, indices in zip(rows, frame, strict=True):
        if len({current[i] for i in indices}) != len(indices):
            raise ArithmeticError("Hai quan sát cùng mã")
        for i in indices:
            code = current[i]
            if code in last:
                j = last[code]
                if parent[i] != parent[j] and not feasible(nodes[i], nodes[j], hz, cfg):
                    raise ArithmeticError("Biên đổi nguồn ngoài rào")
            last[code] = i
        revised.append([dict(p, id=f"L{current[i]}") for p, i in zip(row, indices, strict=True)])
    stats = dict(links=len(graph_edges), before=start, after=objective(current, graph_edges),
                 sweeps=len(moves), moves=sum(len(q["events"]) for q in moves),
                 parentCount=len(set(parent)), issued=len(set(current)))
    return revised, moves, stats
