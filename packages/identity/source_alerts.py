"""Cảnh báo chuyển khóa trong cùng một phiên. Không cập nhật bộ nhớ Duel."""

from collections import Counter

from .tracklet_boundary import _ledger

MODES = ("shared", "multiple", "orphan", "disjoint")


def transitions(before, after):
    """Mỗi cảnh báo chỉ xuất hiện một lần cho một cặp có hướng và một bước."""
    counts = Counter((before[k], after[k]) for k in before.keys() & after.keys())
    events = []
    for (a, b), n in sorted(counts.items()):
        if a == b:
            continue
        modes = ["shared", "disjoint"]
        if n >= 2:
            modes.append("multiple")
        if not counts[a, a] or not counts[b, b]:
            modes.append("orphan")
        events.append(dict(left=a, right=b, count=n, modes=modes))
    for name in sorted(set(before.values()) & set(after.values())):
        if not counts[name, name]:
            events.append(dict(left=name, right=name, count=0, modes=["disjoint"]))
    return events


def inspect_session(frames, *, enabled=False):
    """Các khung phải liên tiếp, gồm cả khung rỗng. Không nối qua khoảng trống."""
    if enabled is False:
        return []
    if enabled is not True:
        raise ValueError("Cờ cảnh báo không hợp lệ")
    ledger, _ = _ledger(frames)
    return [dict(t=t, **event) for t in range(1, len(ledger))
            for event in transitions(ledger[t-1], ledger[t])]
