"""T29 · Kiểm lịch sử một lần trên từng đoạn chuyển nguồn, chỉ dùng ngoại tuyến."""
from bisect import bisect_left
from collections import defaultdict

from . import atomic_intervals, independent_fusion, whole_interval
from .view_hypotheses import keys

MODES = ("all_windows", "context", "prior")


def _history(frames):
    any_owner, per_owner = defaultdict(list), defaultdict(list)
    for t, row in enumerate(frames):
        for point in row:
            for source in keys(point):
                any_owner[source].append(t)
                per_owner[source, point["id"]].append(t)
    return any_owner, per_owner


def _count(ticks, start, end):
    return bisect_left(ticks, end) - bisect_left(ticks, start)


def _windows(first, last, n, hz, mode):
    if mode == "prior":
        yield max(0, first-10*hz), first
    elif mode == "context":
        yield max(0, first-10*hz), min(n, last+1+hz)
    else:
        # Gồm cả khối đầu phiên bị cắt ngắn do lệch pha.
        for origin in range(first-hz+1, last+1):
            yield max(0, origin-10*hz), min(n, origin+2*hz)


def _accept(key, segment, history, n, hz, mode):
    first, last = segment[0]["t"], segment[-1]["t"]
    all_ticks, owned = history
    for lo, hi in _windows(first, last, n, hz, mode):
        for source, owner in key[1]:
            total = _count(all_ticks[source], lo, hi)
            support = _count(owned[source, owner], lo, hi)
            if support < 2*(total-support) or (mode == "prior" and support < max(2, round(.2*hz))):
                return False
    return True


def refine(frames, feet, hz, *, mode="off"):
    if mode == "off":
        return frames, []
    if mode not in MODES:
        raise ValueError("Sai chế độ lịch sử")
    foot, flank = atomic_intervals.candidates(frames, feet, hz)
    history = _history(frames)
    accepted = []
    for key, segment in whole_interval._runs(frames, flank):
        if _accept(key, segment, history, len(frames), hz, mode):
            accepted.extend(segment)
    return independent_fusion.combine(frames, foot, accepted, enabled=True)
