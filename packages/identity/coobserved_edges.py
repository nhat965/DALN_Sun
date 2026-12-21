"""T23 · Dùng hai phía của cùng một phiên để kiểm từng cạnh đồng quan sát."""
from collections import Counter, defaultdict
from itertools import permutations
from math import dist

from .split_interval import _prepare
from .view_hypotheses import keys, xy

MODES = ("near","context","majority","protected")


def _candidate(frames, idx, t, source, target, origin, hz, mode):
    p = frames[t][target]
    core = keys(p)
    tokens = core | {source}
    owner = p["id"]
    if len({cam for cam,_ in tokens})!=len(tokens):
        return
    current = xy(p)
    radius = round(hz*.4) if mode=="near" else 2*hz
    minimum = max(2,round(.2*hz))
    groups = []
    for direction in (-1,1):
        support = []
        valid = 0
        for step in range(1,radius+1):
            j = t+direction*step
            if not 0<=j<len(idx) or not tokens<=idx[j].keys():
                break
            i = idx[j][source]
            point = frames[j][i]
            valid += 1
            if point["id"] == owner and core <= keys(point):
                if dist(current,xy(point)) > .35+2*step/hz:
                    return
                support.append(j)
            elif core <= keys(point) and point["id"] == origin:
                # Trong nhánh bảo vệ, một ID được cả bộ neo công nhận rất gần
                # thời điểm sửa không thể bị xóa.
                if mode=="protected" and step<=minimum:
                    return
        if (len(support)<minimum or abs(support[0]-t) > max(1,round(.4*hz))
                or mode in ("majority","protected") and 2*len(support)<=valid):
            return
        groups.append(support)
    a,b = groups
    return dict(source=list(source),target=target,supportTicks=sorted(a+b),
                left=a[0],right=b[0],foot=None,error=None)


def _plans(frames, idx, history, t, i, hz, mode):
    row = frames[t]
    donor = row[i]
    if len(donor["sources"])!=2:
        return
    first,second = sorted(keys(donor))
    nearby = [n for n,p in enumerate(row) if n!=i and len(keys(p))>=2 and
              dist(xy(donor),xy(p))<=.82]
    for j,k in permutations(nearby,2):
        g,h = keys(row[j]),keys(row[k])
        c,d = dict(g),dict(h)
        shared = c.keys() & d.keys()
        if (first[0] not in d or second[0] not in c or not shared
                or dist(xy(row[j]),xy(row[k])) <= .5):
            continue
        moves = [_candidate(frames,idx,t,z,n,donor["id"],hz,mode)
                 for z,n in ((first,j),(second,k))]
        if not all(moves):
            continue
        if mode=="protected" and any(history[z][donor["id"]] >= history[z][row[n]["id"]]
                                     for z,n in ((first,j),(second,k))):
            continue
        left = min(m["left"] for m in moves)
        right = max(m["right"] for m in moves)
        # Hai quỹ đạo độc lập có cùng một camera quan sát.
        def separate(cam):
            a,b = (cam,c[cam]),(cam,d[cam])
            for u in range(left,right+1):
                if not {a,b} <= idx[u].keys():
                    return False
                p,q = frames[u][idx[u][a]], frames[u][idx[u][b]]
                if p["id"]!=row[j]["id"] or q["id"]!=row[k]["id"] or dist(xy(p),xy(q))<=.5:
                    return False
            return True
        if any(separate(cam) for cam in shared):
            yield dict(t=t,origin=i,moves=moves)


def refine(frames,hz,*,mode="off"):
    if mode=="off":
        return frames,[]
    if type(hz) is not int or hz<1 or mode not in MODES:
        raise ValueError("Sai chế độ")
    idx = _prepare(frames)
    history = defaultdict(Counter)
    for row in frames:
        for p in row:
            for z in keys(p):
                history[z][p["id"]] += 1
    proposals = []
    for t,row in enumerate(frames):
        plans = [e for i in range(len(row)) for e in _plans(frames,idx,history,t,i,hz,mode)]
        def affected(e):
            return [e["origin"]]+[m["target"] for m in e["moves"]]
        counts = Counter(i for e in plans for i in affected(e))
        proposals.extend(e for e in plans if all(counts[n]==1 for n in affected(e)))
    removed = {(e["t"],e["origin"]) for e in proposals}
    output = [dict(enumerate(row)) for row in frames]
    log = []
    for e in proposals:
        if any((u,idx[u][tuple(m["source"])]) in removed for m in e["moves"] for u in m["supportTicks"]):
            continue
        row = output[e["t"]]
        del row[e["origin"]]
        for m in e["moves"]:
            target = row[m["target"]]
            row[m["target"]] = dict(target,sources=sorted([*target["sources"],m["source"]]))
        log.append(e)
    rows = [list(r.values()) for r in output]
    if any(a.keys()!=b.keys() for a,b in zip(idx,_prepare(rows),strict=True)):
        raise ValueError("Mất khóa sau ghép")
    return rows,log
