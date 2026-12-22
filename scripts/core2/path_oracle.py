"""O05. Định lượng trần IDTP trên đồ thị đường đi. Chỉ dùng sau khi chấm, không xuất đường."""
from dataclasses import dataclass
from heapq import heappush, heappop
from itertools import count


@dataclass(frozen=True, slots=True)
class Best:
    score: int
    route: tuple


def graph(size, arcs):
    if type(size) is not int or size < 0:
        raise ValueError("Sai số đỉnh")
    left = [[] for _ in range(size)]
    for i, j in arcs:
        if type(i) is not int or type(j) is not int or not 0 <= i < j < size or i in left[j]:
            raise ValueError("Không phải cạnh của DAG đã đánh số")
        left[j].append(i)
    return left


def optimum(reward, incoming, forbidden):
    """Khi đồng điểm ưu tiên ít đoạn hơn để giảm xung đột không cần thiết."""
    n = len(incoming)
    costs = [(0, 0)]*n
    origins = [-1]*n
    end = -1
    for j in range(n):
        if j in forbidden:
            continue
        previous, best = -1, (0, 0)
        for i in incoming[j]:
            if costs[i] > best:
                previous, best = i, costs[i]
        merit = best[0]+reward[j]
        if merit > 0:
            costs[j] = merit, best[1]-1
            origins[j] = previous
            if end == -1 or costs[j] > costs[end]:
                end = j
    route = []
    score = costs[end][0] if end >= 0 else 0
    while end != -1:
        route.append(end)
        end = origins[end]
    return Best(score, tuple(reversed(route)))


def intersect(routes, reward):
    used = {}
    conflict, weight = None, -1
    for j, item in enumerate(routes):
        for node in item.route:
            if node in used:
                i = used[node]
                # Duyệt trước đoạn có nhiều mốc tham chiếu, không giả định nó đúng.
                burden = reward[i][node]+reward[j][node]
                if burden > weight:
                    conflict, weight = (i, j, node), burden
            else:
                used[node] = j
    return conflict


def bounds(values, arcs, *, budget=256):
    if (type(budget) is not int or budget < 0 or not values or len(set(map(len, values))) != 1
            or any(type(v) is not int or v < 0 for row in values for v in row)):
        raise ValueError("Sai ma trận trọng số hoặc ngân sách")
    size = len(values[0])
    incoming = graph(size, arcs)
    idx = list(range(len(values)))
    current = tuple(optimum(row, incoming, set()) for row in values)
    upper = sum(x.score for x in current)
    order = sorted(idx, key=lambda i: -current[i].score)
    # Mỗi thứ tự ưu tiên tạo một tập đường rời nhau hoàn toàn hợp lệ.
    lower = 0
    for trial in (order, order[::-1], idx):
        used, score = set(), 0
        for i in trial:
            best = optimum(values[i], incoming, used)
            used.update(best.route)
            score += best.score
        lower = max(lower, score)
    heuristic = lower
    queue, sequence = [], count()
    empty = tuple(frozenset() for _ in idx)
    heappush(queue, (-upper, next(sequence), current, empty))
    seen = {empty}
    iterations = 0
    while queue and -queue[0][0] > lower:
        if iterations >= budget:
            break
        value, _, routes, constraints = heappop(queue)
        conflict = intersect(routes, values)
        if conflict is None:
            lower = -value
            break
        i, j, node = conflict
        iterations += 1
        for owner in (i, j):
            limits = list(constraints)
            limits[owner] = constraints[owner] | {node}
            limits = tuple(limits)
            if limits in seen:
                continue
            seen.add(limits)
            alternative = optimum(values[owner], incoming, limits[owner])
            potential = -value-routes[owner].score+alternative.score
            if potential <= lower:
                continue
            new = list(routes)
            new[owner] = alternative
            if intersect(new, values) is None:
                lower = potential
            else:
                heappush(queue, (-potential, next(sequence), tuple(new), limits))
    best_bound = max(lower, -queue[0][0] if queue else 0)
    if not 0 <= heuristic <= lower <= best_bound <= upper:
        raise ArithmeticError("Cận không nhất quán")
    return dict(lower=lower, upper=best_bound, exact=lower == best_bound,
                relaxed=upper, greedy=heuristic, branches=iterations)
