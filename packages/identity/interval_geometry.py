"""T22 · Kiểm tra cả đoạn T21 bằng đường đi và nguồn chiếu độc lập với ID."""
from collections import defaultdict
from itertools import combinations
from math import dist, isfinite

from . import split_interval
from .view_hypotheses import keys, xy

MODES = ("motion", "foot", "box", "joint", "isolated")


def allowed(rows, segment, rays, mode):
    """Giữ quyết định ở cấp đoạn, không cắt bỏ từng khung khó."""
    first = segment[0]["moves"][0]
    lo,hi = first["left"], first["right"]
    if [e["t"] for e in segment] != list(range(lo+1,hi)):
        raise ValueError("Đoạn không liền mạch")
    name = rows[lo+1][first["target"]]["id"]
    x,y = (xy(next(p for p in rows[j] if p["id"]==name)) for j in (lo,hi))
    for e in segment:
        t = e["t"]
        i,j = e["moves"][0]["target"],e["origin"]
        a,b = rows[t][i],rows[t][j]
        predicted = [(u*(hi-t)+v*(t-lo))/(hi-lo) for u,v in zip(x,y,strict=True)]
        if mode in ("motion","joint","isolated") and dist(xy(a),predicted)>.35:
            return False
        if mode=="isolated" and any(min(dist(xy(p),xy(q)) for q in (a,b)) <= .82
                                    for k,p in enumerate(rows[t]) if k not in (i,j)):
            return False
        if mode=="motion":
            continue
        samples = []
        for token in sorted(keys(a)|keys(b)):
            foot,box = rays.get((t,*token),(None,None))
            point = foot if mode=="foot" else box
            if point is None or len(point)!=2 or not all(map(isfinite,point)):
                return False
            if mode in ("joint","isolated") and dist(point,predicted)>.35:
                return False
            samples.append(point)
        if any(dist(p,q)>.25 for p,q in combinations(samples,2)):
            return False
    return True


def refine(frames, hz, rays, *, mode="off"):
    if mode=="off":
        return frames,[]
    if mode not in MODES:
        raise ValueError("Sai chế độ")
    _,events = split_interval.refine(frames,hz,mode="anchor")
    parts = defaultdict(list)
    for e in events:
        m = e["moves"][0]
        name = frames[e["t"]][m["target"]]["id"]
        parts[name,m["left"],m["right"]].append(e)
    accepted = sorted((e for seg in parts.values() if allowed(frames,seg,rays,mode) for e in seg),
                      key=lambda e:(e["t"],e["origin"]))
    rows = [dict(enumerate(row)) for row in frames]
    for e in accepted:
        row = rows[e["t"]]
        idx = e["moves"][0]["target"]
        donor = row.pop(e["origin"])
        row[idx] = dict(row[idx],sources=sorted(row[idx]["sources"]+donor["sources"]))
    return [list(row.values()) for row in rows],accepted
