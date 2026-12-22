"""O06. Cận nguyên cho đồ thị oracle. Mọi đường chỉ tồn tại trong bộ nhớ."""
from dataclasses import dataclass
from math import isfinite

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, linprog, milp
from scipy.sparse import csc_matrix

from . import path_oracle as dag

SCALE = 1_000_000


@dataclass(frozen=True, slots=True)
class Column:
    person: int
    path: tuple
    weight: int


def certificate(values, incoming, prices):
    """Trên một tập đường rời nhau, mỗi giá đỉnh chỉ có thể được cộng lại một lần."""
    if (len(prices) != len(incoming) or any(type(p) is not int or p < 0 for p in prices)
            or any(len(row) != len(prices) for row in values)):
        raise ValueError("Giá đỉnh sai")
    total = sum(prices)
    columns = []
    for k, row in enumerate(values):
        reduced = [v*SCALE-p for v, p in zip(row, prices, strict=True)]
        best = dag.optimum(reduced, incoming, frozenset())
        raw = sum(row[j] for j in best.route)
        if raw*SCALE-sum(prices[j] for j in best.route) != best.score:
            raise ArithmeticError("Sai giá trên đường")
        total += best.score
        if best.route:
            columns.append(Column(k, best.route, raw))
    return total//SCALE, columns


def feasible(values, incoming, selected):
    taken, actors = set(), set()
    score = 0
    for col in selected:
        k = col.person
        if (not 0 <= k < len(values) or k in actors or not col.path
                or any(not 0 <= j < len(incoming) for j in col.path)
                or not taken.isdisjoint(col.path)
                or any(a not in incoming[b] for a, b in zip(col.path, col.path[1:]))
                or sum(values[k][j] for j in col.path) != col.weight):
            raise ArithmeticError("Đường dùng chung, sai cạnh hoặc sai điểm")
        taken.update(col.path)
        actors.add(k)
        score += col.weight
    return score


def program(cols, n, m):
    offsets, indices = [0], []
    for item in cols:
        indices.append(item.person)
        indices.extend(n+j for j in item.path)
        offsets.append(len(indices))
    matrix = csc_matrix((np.ones(len(indices)), indices, offsets), shape=(n+m, len(cols)))
    reward = np.asarray([-c.weight for c in cols], dtype=float)
    return reward, matrix, np.ones(n+m)


def integer(cols, values, incoming):
    if not cols:
        return 0
    cost, a, b = program(cols, len(values), len(incoming))
    res = milp(cost, integrality=1, bounds=Bounds(0., 1.), constraints=LinearConstraint(a, 0., b),
               options={"mip_rel_gap": 0., "node_limit": 5000})
    if res.x is None:
        return 0
    selected = [c for c, x in zip(cols, res.x, strict=True) if x > .5]
    return feasible(values, incoming, selected)


def solve(values, arcs, *, budget=96):
    if type(budget) is not int or budget < 0:
        raise ValueError("Ngân sách không hợp lệ")
    base = dag.bounds(values, arcs, budget=0)
    n, m = len(values), len(values[0])
    incoming = dag.graph(m, arcs)
    lower, upper = base["lower"], base["upper"]
    relaxed, seeds = certificate(values, incoming, [0]*m)
    if relaxed != upper:
        raise ArithmeticError("Sai cận khởi đầu")
    cols = dict.fromkeys(seeds)
    for priority in (range(n), reversed(range(n)), [s.person for s in sorted(seeds, key=lambda c: -c.weight)]):
        used, added = set(), []
        for i in priority:
            best = dag.optimum(values[i], incoming, used)
            if best.score:
                used.update(best.route)
                added.append(Column(i, best.route, best.score))
        lower = max(lower, feasible(values, incoming, added))
        cols.update(dict.fromkeys(added))
    steps, milps = 0, 0
    while steps < budget and lower < upper:
        cost, a, b = program(cols, n, m)
        lp = linprog(cost, A_ub=a, b_ub=b, method="highs-ds")
        if not lp.success or not all(map(isfinite, lp.ineqlin.marginals)):
            raise ArithmeticError("Không lấy được giá đối ngẫu")
        # Nghiệm số chỉ gợi ý giá. Tính lại cả hai cận trên các đường bằng số nguyên.
        prices = [max(0, round(-float(v)*SCALE)) for v in lp.ineqlin.marginals[n:]]
        bound, generated = certificate(values, incoming, prices)
        upper = min(upper, bound)
        chosen = [c for c, v in zip(cols, lp.x, strict=True) if v > .5+1e-6]
        lower = max(lower, feasible(values, incoming, chosen))
        prev = len(cols)
        cols.update(dict.fromkeys(generated))
        steps += 1
        if len(cols) == prev:
            break
    if lower < upper:
        lower = max(lower, integer(tuple(cols), values, incoming))
        milps += 1
    if not 0 <= lower <= upper <= relaxed:
        raise ArithmeticError("Hai cận mâu thuẫn")
    return dict(lower=lower, upper=upper, exact=lower == upper, relaxed=relaxed, columns=len(cols),
                steps=steps, milps=milps, scale=SCALE)
