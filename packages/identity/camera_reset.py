"""T05 · Phục hồi cục bộ sau khi toàn bộ mã của một camera thay đổi."""
from collections import Counter
from itertools import pairwise
from math import dist

from . import source_restart as src


def _match(old, new):
    """Loại cặp có đối thủ ở bất kỳ phía nào, kể cả hộp bị cắt biên."""
    def valid(box):
        _, x, y, u, v, _ = box
        return all(map(src._finite, box[1:])) and u > x and v > y
    if not all(valid(b) for b in old+new):
        return []
    pairs = [(a, b, src._iou(a, b)) for a in old for b in new]
    return [(a[0], b[0]) for a, b, overlap in pairs
            if overlap >= .5 and src._intact(a) and src._intact(b)
            and all(score < .3 for x, y, score in pairs if (a is x) != (b is y))]


def _find(rows, local, first, last, span, limit):
    for cam in sorted(local):
        stream = local[cam]
        index = [{box[0]:box for box in frame} for frame in stream]
        if any(len(d)!=len(f) for d,f in zip(index,stream,strict=True)):
            raise ValueError("Trùng khóa trong một khung")
        if any(k not in index[t] for t,row in enumerate(rows) for c,k in row if c==cam):
            raise ValueError("Mất nguồn cục bộ")
        for t in range(span, len(rows)-span+1):
            left, right = index[t-1], index[t]
            if min(len(left),len(right))<2 or left.keys() & right.keys():
                continue
            if any(last[cam,k] >= t for k in left) or any(first[cam,k]<t for k in right):
                continue
            pairs = _match(stream[t-1],stream[t])
            for a,b in pairs:
                old, new = (cam,a), (cam,b)
                keys = [old]*span+[new]*span
                window = range(t-span,t+span)
                if any(key not in rows[j] for key,j in zip(keys,window)):
                    continue
                groups = [rows[j][key] for key,j in zip(keys,window)]
                if any(dist(p.xy,q.xy)>limit for p,q in pairwise(groups)):
                    continue
                if groups[span-1].sources & rows[t].keys() != groups[span].sources & rows[t-1].keys():
                    continue
                support = src._box_support(stream,t,a,b,span)
                if support is None or support<.5:
                    continue
                peers = set.intersection(*(set(g.sources) for g in groups))
                yield dict(camera=cam,t=t,old=a,new=b,span=span,witnesses=len(peers),
                           min_iou=support,pairs=len(pairs))


def repair(frames, local, hz, *, mode="off"):
    """Không dùng ID nhóm, thời điểm khởi động hoặc ký tự đặc biệt của mô phỏng.

    Cần hộp 640×360 và sàn mét cùng phiên. Tên tạm chỉ dùng trong Duel.
    Hộp gần biên, chuỗi cấp lại nhiều lần hoặc thiếu dữ liệu đều bị từ chối.
    """
    if mode=="off":
        return frames, []
    if mode not in ("peer","cascade","segment") or type(hz) is not int or hz<=0:
        raise ValueError("Sai chế độ hoặc nhịp")
    rows = [src._index(frame) for frame in frames]
    first, last, unsafe = src._lifetimes(rows,local)
    if any(c not in local for row in rows for c,_ in row):
        raise ValueError("Thiếu camera")
    candidates = list(_find(rows,local,first,last,(hz+4)//5,.15+2/hz))
    count = Counter((e["camera"],e[k]) for e in candidates for k in ("old","new"))
    events, aliases = [], {}
    for e in candidates:
        c,t = e["camera"],e["t"]
        old,new = (c,e["old"]),(c,e["new"])
        if not (e["witnesses"] or (mode=="cascade" and e["pairs"]>=2)):
            continue
        if count[old]!=1 or count[new]!=1:
            continue
        stop = last[new]+1
        if mode=="segment":
            # Duel dùng bộ nhớ tối đa 10 giây. Không nhận lại mã cũ bị
            # cấp gián đoạn trong khoảng lịch sử đó. Dừng ở hộp mất đầu tiên.
            stream = local[c]
            if any(not any(b[0]==old[1] for b in stream[j])
                   for j in range(max(first[old],t-10*hz),t)):
                continue
            stop = next((j for j in range(t,stop) if not any(b[0]==new[1] for b in stream[j])),stop)
            e["stop"] = stop
        elif old in unsafe or new in unsafe:
            continue
        aliases[new] = old[1],stop
        events.append(e)
    def code(t,c,k):
        alias,stop = aliases.get((c,k),(k,0))
        return alias if t<stop else k
    coded = [[dict(p,sources=[[c,code(t,c,k)] for c,k in p["sources"]])
              for p in frame] for t,frame in enumerate(frames)]
    return coded, events
