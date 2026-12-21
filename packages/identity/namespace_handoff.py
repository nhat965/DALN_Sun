"""S02 · Giả thuyết đổi đồng thời không gian mã cục bộ, chỉ trong một phiên."""
from collections import Counter
from . import source_restart as local_keys


def _pairs(left, right):
    """Cặp tốt nhất hai chiều phải cách biệt cả với đối thủ bị cắt biên."""
    def plausible(box):
        _,x,y,u,v,score=box
        return all(map(local_keys._finite,box[1:])) and x<u and y<v and 0<score<=1
    if not all(plausible(b) for b in [*left,*right]):
        return []
    scores = [(a,b,local_keys._iou(a,b)) for a in left for b in right]
    matches = []
    for a,b,value in scores:
        if value < .5:
            continue
        rival = max((v for l,r,v in scores if (l is a) != (r is b)),default=0.)
        if value-rival >= .1:
            matches.append((a[0],b[0],float(value),float(rival)))
    return matches


def _witness(rows,t,cam,a,b):
    left,right=rows[t-1],rows[t]
    if (cam,a) not in left or (cam,b) not in right:
        return False
    before=left[cam,a].sources
    after=right[cam,b].sources
    # Cần một khóa camera khác không đổi và không có bằng chứng tách sang nhóm khác.
    stable=before & after
    return bool(stable) and before & right.keys()==stable and after & left.keys()==stable


def _handoffs(cam, stream, first, last, mode, rows):
    # Mọi khóa cũ phải hết hiệu lực. Không xem ký tự hoặc thứ tự Local ID.
    active = 0
    starts = Counter(i for (c,k),i in first.items() if c==cam)
    ends = Counter(i for (c,k),i in last.items() if c==cam)
    for t in range(1,len(stream)):
        active += starts[t-1] - ends[t-1]
        left,right = stream[t-1],stream[t]
        if active or min(len(left),len(right))<2:
            continue
        pairs = _pairs(left,right)
        pairs=[p for p in pairs if _witness(rows,t,cam,p[0],p[1])]
        if len(pairs)<2 or (mode=="strict" and len(pairs)!=max(len(left),len(right))):
            continue
        for a,b,score,other in pairs:
            yield dict(t=t,camera=cam,old=a,new=b,iou=score,competitor=other,
                       size=len(pairs),complete=len(left)==len(right)==len(pairs))


def repair(frames, local, hz, *, mode="off"):
    """Khóa phải do một tracker cấp không tái sử dụng trong một đời tracker.

    Chỉ đổi tên nguồn nội bộ trước Duel, không cấp Global ID. Xét toàn phiên.
    Cần nhận luồng cục bộ cùng phạm vi, kể cả các hộp chưa được ghép sàn.
    Không suy từ tín hiệu này rằng một lần khởi động vật lý đã xảy ra.
    """
    if mode=="off":
        return frames,[]
    if mode not in ("strict","subset") or type(hz) is not int or hz<=0:
        raise ValueError("Sai nhánh hoặc nhịp")
    rows=[local_keys._index(frame) for frame in frames]
    first,last,_=local_keys._lifetimes(rows,local)
    for t,row in enumerate(rows):
        present={(c,b[0]) for c in local for b in local[c][t]}
        if len(present)!=sum(len(local[c][t]) for c in local) or not row.keys()<=present:
            raise ValueError("Thiếu hoặc trùng khóa cục bộ")
    candidates=[e for c in sorted(local) for e in _handoffs(c,local[c],first,last,mode,rows)]
    touched=Counter((e["camera"],e[k]) for e in candidates for k in ("old","new"))
    blocked={(e["camera"],e["t"]) for e in candidates
             if any(touched[e["camera"],e[k]]!=1 for k in ("old","new"))}
    events=[e for e in candidates if (e["camera"],e["t"]) not in blocked]
    if not events:
        return frames,[]
    aliases={(e["camera"],e["new"]):e["old"] for e in events}
    changed=[[dict(p,sources=[[c,aliases.get((c,k),k)] for c,k in p["sources"]])
              for p in row] for row in frames]
    return changed,events
