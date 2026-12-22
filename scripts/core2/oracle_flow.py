"""O07. Luồng nhiều loại cho cận oracle. Chỉ dùng sau khi dự đoán đã niêm phong."""
from collections import defaultdict
from math import isfinite
import warnings

import numpy as np
from scipy.optimize import OptimizeWarning, linprog
from scipy.sparse import csc_matrix

from . import path_oracle as dag, priced_paths as prices


def ends(v, incoming):
    """Điểm lớn nhất tới và rời từng đoạn, tính cả đoạn hiện tại."""
    front, back = list(v), list(v)
    for j, nodes in enumerate(incoming):
        front[j] += max((front[i] for i in nodes), default=0)
    for j in range(len(v)-1, -1, -1):
        for i in incoming[j]:
            back[i] = max(back[i], v[i]+back[j])
    return front, back


def filter_graph(values, incoming, lower):
    sides = [ends(v, incoming) for v in values]
    free = [max(a, default=0) for a, _ in sides]
    ceiling = sum(free)
    if not 0 <= lower <= ceiling:
        raise ValueError("Cận sai")
    for row, (left, right), best in zip(values, sides, free, strict=True):
        needed = lower-(ceiling-best)
        # Một nghiệm tốt hơn lower phải đi qua các đoạn và cạnh được giữ dưới đây.
        removed = {j for j in range(len(row)) if left[j]+right[j]-row[j] <= needed}
        edges = [[i for i in pred if left[i]+right[j] > needed] for j, pred in enumerate(incoming)]
        yield edges, removed


def system(values, layers):
    """x(k,u,v) đi vào v, kể cả từ nguồn. Mỗi đỉnh có thể là điểm kết thúc."""
    n, m = len(values), len(values[0])
    # Hàng [0,m) là sức chứa chung. Tiếp đến là nguồn và bảo toàn luồng từng lớp.
    index, cols, reward = [], [], []
    for k, (pred, removed) in enumerate(layers):
        src = m+k*(m+1)
        for j, nodes in enumerate(pred):
            if j in removed:
                continue
            for i in [-1, *nodes]:
                if i in removed:
                    raise ArithmeticError("Không được giữ cạnh nối đỉnh đã cắt")
                index.extend((j, src+i+1, src+j+1))
                cols.append((k, i, j))
                reward.append(-values[k][j])
    limit = np.r_[np.ones(m), np.zeros(n*(m+1))]
    limit[m::m+1] = 1.
    data = np.tile([1., 1., -1.], len(cols))
    matrix = csc_matrix((data, index, np.arange(0, len(data)+1, 3)), shape=(len(limit), len(cols)))
    return np.array(reward, dtype=float), matrix, limit, cols


def paths(values, flow, cols):
    """Tách luồng dương thành đường. Mỗi ứng viên được kiểm trên đồ thị đầy đủ."""
    successors = [defaultdict(dict) for _ in values]
    for (k, i, j), x in zip(cols, flow, strict=True):
        if x > 1.e-7:
            successors[k][i][j] = float(x)
    for k, network in enumerate(successors):
        while network[-1]:
            route, i = [], -1
            while network[i]:
                j = max(network[i], key=network[i].get)
                route.append(j)
                i = j
            edges = list(zip([-1, *route[:-1]], route, strict=True))
            delta = min(network[i][j] for i, j in edges)
            for i, j in edges:
                network[i][j] -= delta
                if network[i][j] < 1.e-7:
                    del network[i][j]
            yield prices.Column(k, tuple(route), sum(values[k][j] for j in route))


def certify(values, layers, p, lower):
    value = sum(p)
    candidates = []
    for k, (v, (pred, removed)) in enumerate(zip(values, layers, strict=True)):
        best = dag.optimum([w*prices.SCALE-t for w, t in zip(v, p, strict=True)], pred, removed)
        value += best.score
        if best.route:
            candidates.append(prices.Column(k, best.route, sum(v[j] for j in best.route)))
    return max(lower, value//prices.SCALE), candidates


def solve(values, arcs, *, lower=None, upper=None, max_seconds=120):
    init = dag.bounds(values, arcs, budget=0)
    lo = max(init["lower"], 0 if lower is None else lower)
    hi = min(init["upper"], init["upper"] if upper is None else upper)
    if lo > hi or type(lo) is not int or type(hi) is not int:
        raise ValueError("Sai cận đầu")
    if lo == hi:
        return dict(lower=lo, upper=hi, exact=True, status="known")
    incoming = dag.graph(len(values[0]), arcs)
    layers = list(filter_graph(values, incoming, lo))
    cost, matrix, b, cols = system(values, layers)
    if not cols:
        return dict(lower=lo, upper=lo, exact=True, status="eliminated")
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="Unrecognized options detected: .*", category=OptimizeWarning)
        lp = linprog(cost, A_ub=matrix, b_ub=b, method="highs-ds",
                     options={"time_limit": max_seconds, "threads": 1})
    if not lp.success:
        return dict(lower=lo, upper=hi, exact=False, status=str(lp.message), variables=len(cols))
    dual = lp.ineqlin.marginals[:len(incoming)]
    if not all(map(isfinite, dual)):
        raise ArithmeticError("Thiếu giá đỉnh")
    p = [max(0, round(-float(a)*prices.SCALE)) for a in dual]
    full, independent = prices.certificate(values, incoming, p)
    pruned, active = certify(values, layers, p, lo)
    options = tuple(dict.fromkeys([*paths(values, lp.x, cols), *active, *independent]))
    trial = prices.integer(options, values, incoming)
    lo, hi = max(lo, trial), min(hi, full, pruned)
    if lo > hi:
        raise ArithmeticError("Hai chứng chỉ mâu thuẫn")
    return dict(lower=lo, upper=hi, exact=lo == hi, status="lp", fullCertificate=full, restricted=pruned,
                variables=len(cols), rounds=int(lp.nit), trial=trial, columns=len(options),
                fractional=int(np.sum((lp.x > 1.e-7) & (lp.x < 1.-1.e-7))))
