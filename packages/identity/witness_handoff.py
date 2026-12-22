"""S08 · Bổ sung bằng chứng từ hai góc khác khi chỉ còn một cặp hộp."""
from collections import Counter

from . import namespace_handoff as base

keys = base.local_keys


def _single(camera, stream, first, last, rows, hz):
    start = Counter(t for (c, _), t in first.items() if c == camera)
    stop = Counter(t for (c, _), t in last.items() if c == camera)
    active = 0
    span = max(2, round(.2*hz))
    for t in range(1,len(stream)):
        active += start[t-1]-stop[t-1]
        if active or not stream[t-1] or not stream[t]:
            continue
        pairs = [p for p in base._pairs(stream[t-1],stream[t])
                 if base._witness(rows,t,camera,p[0],p[1])]
        if len(pairs) != 1:
            continue
        a, b, score, rival = pairs[0]
        witnesses = keys._witnesses(rows,t,(camera,a),(camera,b),span,.15+2/hz)
        if len({c for c,_ in witnesses if c != camera}) >= 2:
            yield dict(t=t,camera=camera,old=a,new=b,iou=score,competitor=rival,
                       size=1,complete=len(stream[t-1]) == len(stream[t]) == 1,
                       support=len(witnesses),span=span)


def repair(frames, local, hz, *, mode="off"):
    if mode in ("off","subset"):
        return base.repair(frames,local,hz,mode=mode)
    if mode != "witness" or type(hz) is not int or hz < 1:
        raise ValueError("Sai nhánh hoặc nhịp")
    rows = [keys._index(frame) for frame in frames]
    first, last, _ = keys._lifetimes(rows,local)
    for t, row in enumerate(rows):
        present = {(c,b[0]) for c in local for b in local[c][t]}
        if len(present) != sum(len(local[c][t]) for c in local) or not row.keys() <= present:
            raise ValueError("Thiếu hoặc trùng khóa nguồn")
    candidates = []
    for c in sorted(local):
        candidates.extend(base._handoffs(c,local[c],first,last,"subset",rows))
        candidates.extend(_single(c,local[c],first,last,rows,hz))
    used = Counter((e["camera"],e[k]) for e in candidates for k in ("old","new"))
    blocked = {(e["camera"],e["t"]) for e in candidates
               if any(used[e["camera"],e[k]] != 1 for k in ("old","new"))}
    events = [e for e in candidates if (e["camera"],e["t"]) not in blocked]
    if not events:
        return frames, []
    aliases = {(e["camera"],e["new"]):e["old"] for e in events}
    result = [[dict(p,sources=[[c,aliases.get((c,k),k)] for c,k in p["sources"]])
               for p in row] for row in frames]
    return result, events
