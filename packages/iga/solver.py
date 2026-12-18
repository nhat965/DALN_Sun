"""Exact set partitioning on small, pre-gated IGA components.

The caller supplies singleton costs and encodes camera/time conflicts in
cannot or exclusions. Links are directed metadata and need not be obs IDs.
Optimality covers only the supplied hypotheses. Timeout abstains everywhere.
"""
from dataclasses import dataclass
from math import isfinite
from time import monotonic


@dataclass(frozen=True)
class Hypothesis:
    key: str
    obs: tuple[str, ...]
    cost: float
    links: tuple[tuple[str, str], ...] = ()
    anchor: str | None = None


@dataclass(frozen=True)
class Result:
    selected: tuple[str, ...]
    unresolved: tuple[str, ...]
    cost: float
    optimal: bool


def _name(value):
    if not isinstance(value, str) or not value:
        raise ValueError("expected a nonempty string identifier")
    return value


def _pair(pair):
    if isinstance(pair, str):
        raise ValueError("expected a pair of identifiers")
    a, b = pair
    return _name(a), _name(b)


def _number(value):
    if isinstance(value, bool) or not isfinite(value):
        raise ValueError("expected a finite cost or time budget")
    return float(value)


def _solve(hypotheses, penalties, *, cannot=(), exclusions=(), timeout_s=1.0, forbidden=None):
    deadline = monotonic() + _number(timeout_s)
    if timeout_s < 0:
        raise ValueError("negative timeout")
    items = {}
    for h in hypotheses:
        if _name(h.key) in items or not h.obs or isinstance(h.obs, str):
            raise ValueError("duplicate hypothesis key or empty observation set")
        if h.anchor is not None:
            _name(h.anchor)
        if any(_name(o) not in penalties for o in h.obs):
            raise ValueError("missing observation penalty")
        items[h.key] = h

    # Finite binary floats admit a common power-of-two denominator. This
    # preserves strict objective ordering without rounding away small margins.
    weights = {_name(o): _number(p).as_integer_ratio() for o, p in penalties.items()}
    prices = {k: _number(h.cost).as_integer_ratio() for k, h in items.items()}
    scale = max((d for _, d in (*weights.values(), *prices.values())), default=1)
    penalty = {o: n * (scale // d) for o, (n, d) in weights.items()}
    total = sum(penalty.values())
    observations = tuple(sorted(penalty))
    fallback = Result((), observations, total / scale, False)

    conflicts = {o: set() for o in observations}
    for pair in cannot:
        a, b = _pair(pair)
        if a not in conflicts or b not in conflicts:
            raise ValueError("unknown observation in cannot")
        conflicts[a].add(b)

    # Relative to all-unresolved, each selected path saves the penalties
    # of its observations minus its cost. A nonpositive saving can always
    # be dropped, resolving objective ties conservatively.
    bits, savings = {}, {}
    coverage, anchors = {}, {}
    for k in sorted(items):
        h = items[k]
        obs = set(h.obs)
        links = tuple(map(_pair, h.links))
        if len(obs) != len(h.obs) or any(conflicts[o] & obs for o in obs) or forbidden in links:
            continue
        n, d = prices[k]
        gain = sum(penalty[o] for o in obs) - n * (scale // d)
        if gain <= 0:
            continue
        bit = 1 << len(bits)
        bits[k] = bit
        savings[bit] = gain
        for o in obs:
            coverage[o] = coverage.get(o, 0) | bit
        if h.anchor is not None:
            anchors[h.anchor] = anchors.get(h.anchor, 0) | bit

    blocks = {}
    for k, bit in bits.items():
        h = items[k]
        blocks[bit] = anchors.get(h.anchor, 0)
        for o in h.obs:
            blocks[bit] |= coverage[o]
    for pair in exclusions:
        a, b = _pair(pair)
        if a not in items or b not in items or a == b:
            raise ValueError("invalid hypothesis exclusion")
        if a in bits and b in bits:
            blocks[bits[a]] |= bits[b]
            blocks[bits[b]] |= bits[a]

    # Dynamic programming over remaining candidates. Each branch either
    # discards the first key or selects it and removes all conflicting paths.
    # Explicit stack avoids Python recursion limits on large candidate lists.
    full = (1 << len(bits)) - 1
    memo = {0: (0, 0)}
    stack = [full]
    while stack:
        if monotonic() >= deadline:
            return fallback
        mask = stack.pop()
        if mask in memo:
            continue
        bit = mask & -mask
        take, skip = mask & ~blocks[bit], mask ^ bit
        if take not in memo or skip not in memo:
            stack.extend((mask, take, skip))
            continue
        gain, chosen = memo[take]
        with_path = (gain + savings[bit], chosen | bit)
        memo[mask] = with_path if with_path[0] >= memo[skip][0] else memo[skip]
    gain, chosen = memo[full]
    selected = tuple(k for k, bit in bits.items() if chosen & bit)
    unresolved = tuple(o for o in observations if not coverage.get(o, 0) & chosen)
    return Result(selected, unresolved, (total - gain) / scale, True)


def solve(hypotheses, penalties: dict[str, float], *, cannot=(), exclusions=(), timeout_s=1.0) -> Result:
    """Minimize path costs plus penalties, using each observation exactly once."""
    return _solve(hypotheses, penalties, cannot=cannot, exclusions=exclusions, timeout_s=timeout_s)


def margin(hypotheses, penalties, result, link, **kwargs) -> float | None:
    """Cost increase after forbidding every path with the selected directed link.

    Pass the same component, penalties and constraints used for result.
    A tied alternative has zero margin. An unresolved-only solution is feasible.
    """
    if not result.optimal:
        return None
    rows = tuple(hypotheses)
    link = _pair(link)
    if not any(h.key in result.selected and link in h.links for h in rows):
        return None
    alternative = _solve(rows, penalties, forbidden=link, **kwargs)
    if not alternative.optimal or alternative.cost < result.cost:
        return None
    return alternative.cost - result.cost
