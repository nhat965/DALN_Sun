"""T33 · Hợp hai danh sách quyết định, luôn dựa trên khung trước khi sửa."""
from . import independent_fusion as combine, interval_consensus as segments


def _union(left, right):
    """Giữ mọi mốc dùng để hậu kiểm. Hai ứng viên có cùng nguồn và cùng đích."""
    extra = {tuple(m["source"]):m for m in right["moves"]}
    moves = []
    for old in left["moves"]:
        new = extra[tuple(old["source"])]
        ticks = sorted(set(old["supportTicks"]) | set(new["supportTicks"]))
        moves.append(dict(old, supportTicks=ticks, left=min(old["left"],new["left"]),
                          right=max(old["right"],new["right"])))
    return dict(left,moves=moves)


def merge(frames, original, additional, *, enabled=False):
    if not enabled:
        return frames, []
    used = combine._write_set(frames,original)
    combine._write_set(frames,additional)
    by_event = {segments.signature(e):e for e in original}
    accepted = []
    for _, sequence in segments.whole_interval._runs(frames,additional):
        present = [segments.signature(e) in by_event for e in sequence]
        if all(present):
            for event in sequence:
                key = segments.signature(event)
                by_event[key] = _union(by_event[key],event)
        elif not any(present) and used.isdisjoint(combine._write_set(frames,sequence)):
            accepted.extend(sequence)
    return combine.combine(frames,list(by_event.values()),accepted,enabled=True)
