"""O08. Tách các đỉnh có luồng của nhiều lớp để kiểm nghiệm nguyên trên phần chưa khép."""
from collections import defaultdict
from heapq import heappop, heappush
from itertools import count
import warnings

from scipy.optimize import linprog, OptimizeWarning

from . import oracle_flow as flow, path_oracle as dag, priced_paths as prices


def restrict(values, incoming, lower, disabled):
    layers = []
    for k, (arcs, removed) in enumerate(flow.filter_graph(values, incoming, lower)):
        blocked = removed | {j for owner, j in disabled if k == owner}
        pred = [[i for i in row if i not in blocked] if j not in blocked else [] for j, row in enumerate(arcs)]
        layers.append((pred, blocked))
    return layers


def conflict(entries, solution, values):
    used = defaultdict(lambda: defaultdict(float))
    for (k, _, v), x in zip(entries, solution, strict=True):
        if x > 1e-7:
            used[v][k] += float(x)
    choices = []
    for v, claims in used.items():
        if len(claims) > 1:
            (a, x), (b, y) = sorted(claims.items(), key=lambda r: -r[1])[:2]
            choices.append((min(x, y), values[a][v]+values[b][v], v, a, b))
    if not choices:
        return None
    _, _, v, a, b = max(choices)
    return (a, v), (b, v)


def branch(values, incoming, lower, bound, disabled):
    layers = restrict(values, incoming, lower, disabled)
    cost, matrix, limits, cols = flow.system(values, layers)
    if not cols:
        return lower, lower, None
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="Unrecognized options detected: .*", category=OptimizeWarning)
        lp = linprog(cost, A_ub=matrix, b_ub=limits, method="highs-ds", options={"threads": 1, "time_limit": 60})
    if not lp.success:
        return lower, bound, None
    vals = [max(0, round(-float(x)*prices.SCALE)) for x in lp.ineqlin.marginals[:len(incoming)]]
    if len(vals) != len(incoming):
        raise ArithmeticError("Thiếu giá cho DAG")
    cap, choices = flow.certify(values, layers, vals, lower)
    cap = min(cap, bound)
    if cap <= lower:
        return lower, lower, None
    options = tuple(dict.fromkeys([*flow.paths(values, lp.x, cols), *choices]))
    if any((col.person, j) in disabled for col in options for j in col.path):
        raise ArithmeticError("Đã dùng một đỉnh bị cấm")
    feasible = max(lower, prices.integer(options, values, incoming))
    if feasible > cap:
        raise ArithmeticError("Nghiệm nguyên vượt cận")
    return feasible, cap, conflict(cols, lp.x, values)


def solve(values, arcs, lower, upper, *, budget=40):
    free = dag.bounds(values, arcs, budget=0)
    if (any(type(v) is not int for v in (lower, upper, budget)) or budget < 0
            or not 0 <= lower <= upper <= free["upper"] or upper < free["lower"]):
        raise ValueError("Sai cận hoặc ngân sách")
    lower = max(lower, free["lower"])
    incoming = dag.graph(len(values[0]), arcs)
    queue, created = [], count()
    closed = steps = 0
    pending = {frozenset()}
    heappush(queue, (-upper, next(created), frozenset()))
    while queue and steps < budget and -queue[0][0] > lower:
        raw, _, state = heappop(queue)
        steps += 1
        lower, cap, clash = branch(values, incoming, lower, -raw, state)
        if cap <= lower:
            continue
        if not clash:
            closed = max(closed, cap)
            continue
        for item in clash:
            child = state | {item}
            if child not in pending:
                pending.add(child)
                heappush(queue, (-cap, next(created), child))
    high = max(closed, lower, -queue[0][0] if queue else 0)
    return dict(lower=lower, upper=high, exact=lower == high, lpCount=steps, budget=budget,
                unresolved=bool(closed > lower), pending=sum(-v > lower for v, _, _ in queue))
