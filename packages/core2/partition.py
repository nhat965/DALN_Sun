"""Phân hoạch tập con tương thích. Ràng buộc cấm có ưu tiên tuyệt đối."""
from dataclasses import dataclass
from functools import lru_cache
from itertools import combinations
from math import isfinite


@dataclass(frozen=True, slots=True)
class Edge:
    i: int
    j: int
    value: float
    reason: str
    distance: float
    evidence: int = 0

    @property
    def allowed(self):
        return self.reason == "eligible"


@dataclass(frozen=True, slots=True)
class Solution:
    blocks: tuple[tuple[int, ...], ...]
    value: float
    fallback: int
    largest: int


def _bits(mask):
    while mask:
        bit = mask & -mask
        yield bit.bit_length() - 1
        mask ^= bit


def _exact(component, neighbors, costs):
    """Quy hoạch động trên tập còn lại, chọn clique chứa đỉnh đầu tiên."""
    def cliques(candidates, members, value):
        yield members, value
        while candidates:
            bit = candidates & -candidates
            candidates ^= bit
            v = bit.bit_length() - 1
            extra = sum(costs[v][u] for u in _bits(members))
            yield from cliques(candidates & neighbors[v], members | bit, value + extra)

    @lru_cache(maxsize=None)
    def visit(mask):
        if not mask:
            return 0.0, ()
        anchor = mask & -mask
        v = anchor.bit_length()-1
        best, solution = float("-inf"), ()
        for part, value in cliques(mask & neighbors[v], anchor, 0.0):
            others, rest = visit(mask ^ part)
            total = value + others
            if total > best:
                best, solution = total, (part, *rest)
        return best, solution

    if all((neighbors[i] | (1 << i)) & component == component for i in _bits(component)):
        # Mọi trọng số đều dương. Thành phần đã là một clique.
        return (component,)
    answer = visit(component)[1]
    visit.cache_clear()
    return answer


def _safe_greedy(component, neighbors, costs):
    """Trần chi phí cho cảnh đông. Vẫn phải kiểm mọi cặp giữa hai cụm."""
    groups = {i: 1 << i for i in _bits(component)}
    edges = sorted((-costs[i][j], i, j) for i, j in combinations(groups, 2) if j in costs[i])
    for _, i, j in edges:
        a, b = groups[i], groups[j]
        if a == b or any(neighbors[u] & b != b for u in _bits(a)):
            continue
        for v in _bits(a | b):
            groups[v] = a | b
    return tuple(sorted(set(groups.values())))


def solve(n, edges, *, must=(), limit=13):
    """Mỗi nguồn xuất hiện đúng một lần. Cạnh thiếu là cấm. Không suy diễn bắc cầu."""
    if type(n) is not int or n < 0 or type(limit) is not int or not 1 <= limit <= 18:
        raise ValueError("Kích thước đồ thị không hợp lệ")
    points = list(range(n))
    compatibility, votes, seen = [0] * n, [{} for _ in points], set()
    for edge in edges:
        i, j = edge.i, edge.j
        if (type(i) is not int or type(j) is not int or not 0 <= i < j < n or (i, j) in seen
                or not isfinite(edge.value) or not isfinite(edge.distance) or edge.distance < 0):
            raise ValueError("Sai hoặc lặp cạnh")
        seen.add((i, j))
        if not edge.allowed:
            continue
        if edge.value <= 0:
            raise ValueError("Cạnh tương thích cần lợi ích dương")
        votes[i][j] = votes[j][i] = edge.value
        compatibility[i] |= 1 << j
        compatibility[j] |= 1 << i
    # Co các ràng buộc bắt buộc đã được xác thực, không bỏ qua mâu thuẫn trong bao đóng.
    owner = [1 << i for i in points]
    for i, j in must:
        if type(i) is not int or type(j) is not int or not (0 <= i < n and 0 <= j < n) or i == j:
            raise ValueError("Sai ràng buộc bắt buộc")
        union = owner[i] | owner[j]
        for v in _bits(union):
            if (compatibility[v] | (1 << v)) & union != union:
                raise ValueError("Ràng buộc bắt buộc gặp cạnh cấm")
            owner[v] = union
    units = tuple(dict.fromkeys(owner))
    if len(units) == n:
        neighbors, costs = compatibility, votes
    else:
        neighbors, costs = [0]*len(units), [{} for _ in units]
        for i, j in combinations(range(len(units)), 2):
            if any(compatibility[v] & units[j] != units[j] for v in _bits(units[i])):
                continue
            total = sum(votes[v][u] for v in _bits(units[i]) for u in _bits(units[j]))
            costs[i][j] = costs[j][i] = total
            neighbors[i] |= 1 << j
            neighbors[j] |= 1 << i
    left, largest, fallback = (1 << len(units)) - 1, 0, 0
    blocks = []
    while left:
        frontier = left & -left
        component = frontier
        while frontier:
            joint = 0
            for i in _bits(frontier):
                joint |= neighbors[i]
            frontier = joint & ~component
            component |= frontier
        left ^= component
        size = component.bit_count()
        largest = max(largest, size)
        if size > limit:
            parts = _safe_greedy(component, neighbors, costs)
            fallback += 1
        else:
            parts = _exact(component, neighbors, costs)
        blocks.extend(tuple(_bits(sum(units[v] for v in _bits(mask)))) for mask in parts)
    objective = sum(votes[i][j] for g in blocks for i, j in combinations(g, 2))
    return Solution(tuple(sorted(blocks)), objective, fallback, largest)
