"""T25 · Ghép hai danh sách chỉnh sửa chỉ khi các nguồn độc lập trong cùng phiên."""
from .split_interval import _prepare
from .view_hypotheses import keys


def _write_set(frames, events):
    sources = set()
    touched = set()
    for e in events:
        t = e["t"]
        if not 0<=t<len(frames):
            raise ValueError("Sai chỉ số khung")
        ids = {e["origin"]} | {m["target"] for m in e["moves"]}
        if any(not 0<=i<len(frames[t]) or (t,i) in touched for i in ids):
            raise ValueError("Tranh chấp trong một phương án")
        touched.update((t,i) for i in ids)
        for i in ids:
            sources.update(keys(frames[t][i]))
        if keys(frames[t][e["origin"]])!={tuple(m["source"]) for m in e["moves"]}:
            raise ValueError("Thiếu nguồn gốc")
    return sources


def combine(frames, first, second, *, enabled=False):
    if not enabled:
        return frames,[]
    before = _prepare(frames)
    if _write_set(frames,first) & _write_set(frames,second):
        return frames,[]
    events = sorted([*first,*second],key=lambda e:(e["t"],e["origin"]))
    rows = [dict(enumerate(row)) for row in frames]
    for e in events:
        row = rows[e["t"]]
        del row[e["origin"]]
        for m in e["moves"]:
            i = m["target"]
            row[i] = dict(row[i],sources=sorted(row[i]["sources"]+[list(m["source"])]))
    results = [list(row.values()) for row in rows]
    if any(a.keys()!=b.keys() for a,b in zip(before,_prepare(results),strict=True)):
        raise ValueError("Thay đổi nguồn đầu vào")
    return results,events
