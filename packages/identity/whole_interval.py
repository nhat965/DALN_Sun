"""T18 · Kiểm tra cả hai biên trước khi chấp nhận tách nhóm."""
from collections import defaultdict

from . import parallel_anchors as anchors
from .view_hypotheses import index, keys


def _runs(frames, proposals):
    by_source = defaultdict(list)
    for e in proposals:
        row=frames[e["t"]]
        signature=tuple(sorted((tuple(m["source"]),row[m["target"]]["id"]) for m in e["moves"]))
        by_source[row[e["origin"]]["id"],signature].append(e)
    for key,events in by_source.items():
        segment=[]
        for e in events:
            if segment and segment[-1]["t"]+1 != e["t"]:
                yield key,segment
                segment=[]
            segment.append(e)
        if segment:
            yield key,segment


def _proven(key,segment,rows,mode,hz):
    origin,signature=key
    left,right=segment[0]["t"]-1,segment[-1]["t"]+1
    window=max(1,round(.2*hz)) if mode=="strict" else 1
    if left+1<window or right+window>len(rows):
        return False
    for z,owner in signature:
        # Mỗi nguồn phải trở về đúng nhóm neo. ID đơn lẻ có thể bị chuyển.
        core=set().union(*(keys(rows[e["t"]][owner]) for e in segment))
        if len(core)<2:
            return False
        for j in range(left+1-window,right+window):
            if owner not in rows[j] or not core<=keys(rows[j][owner]):
                return False
    for t in [*range(left+1-window,left+1),*range(right,right+window)]:
        if mode in ("clear","strict") and origin in rows[t]:
            return False
        for z,owner in signature:
            if owner not in rows[t] or z not in keys(rows[t][owner]):
                return False
    return True


def refine(frames,hz,*,mode="off"):
    if mode=="off":
        return frames,[]
    if mode not in ("flank","clear","strict"):
        raise ValueError("Sai phương án")
    rows=[{p["id"]:p for p in row} for row in frames]
    if any(len(a)!=len(b) for a,b in zip(rows,frames)):
        raise ValueError("Trùng mã dự đoán")
    _,proposals=anchors.partition(frames,hz,enabled=True)
    accepted=[]
    for key,segment in _runs(frames,proposals):
        if _proven(key,segment,rows,mode,hz):
            accepted.extend(segment)
    # Không dùng điểm vừa bị xóa làm bằng chứng của một đoạn lân cận.
    removed={(e["t"],frames[e["t"]][e["origin"]]["id"]) for e in accepted}
    output=[dict(enumerate(row)) for row in frames]
    log=[]
    for key,segment in _runs(frames,accepted):
        window=max(1,round(.2*hz)) if mode=="strict" else 1
        lo,hi=segment[0]["t"],segment[-1]["t"]
        if any((j,k) in removed for j in [*range(lo-window,lo),*range(hi+1,hi+1+window)]
               for _,k in key[1]):
            continue
        for e in segment:
            row=output[e["t"]]
            del row[e["origin"]]
            for move in e["moves"]:
                i=move["target"]
                row[i]=dict(row[i],sources=sorted([*row[i]["sources"],move["source"]]))
            log.append(e)
    result=[list(row.values()) for row in output]
    if any(a.keys()!=b.keys() for a,b in zip(index(frames),index(result),strict=True)):
        raise ValueError("Thiếu nguồn sau phân nhóm")
    return result,sorted(log,key=lambda e:(e["t"],e["origin"]))
