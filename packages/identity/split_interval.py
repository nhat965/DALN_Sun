"""T21 · Ghép trong một khoảng được kiểm chứng ở cả hai đầu, chỉ dùng ngoại tuyến."""
from collections import Counter
from itertools import combinations
from math import dist, isfinite

from .view_hypotheses import keys, xy


def _prepare(frames):
    positions = []
    for row in frames:
        used, names = {}, set()
        for i, point in enumerate(row):
            name = point["id"]
            group = keys(point)
            if (not isinstance(name, str) or not name or name in names
                    or not group or len({c for c,_ in group}) != len(point["sources"])
                    or not group.isdisjoint(used) or not all(map(isfinite, xy(point)))):
                raise ValueError("Nhóm không hợp lệ")
            used.update(dict.fromkeys(group, i))
            names.add(name)
        positions.append(used)
    return positions


def _locate(rows, tokens, t):
    return {rows[t][z] for z in tokens if z in rows[t]} if tokens <= rows[t].keys() else set()


def _segment(frames, rows, t, tokens, hz):
    width = max(2, round(.2 * hz))
    if t < width:
        return
    left = _locate(rows, tokens, t-1)
    if len(left) != 1:
        return
    owner = frames[t-1][next(iter(left))]["id"]
    choices = []
    for j in range(t, min(len(rows), t+2*hz+1)):
        pair = _locate(rows, tokens, j)
        if len(pair) == 1:
            break
        if len(pair) != 2 or j == t+2*hz:
            return
        a, b = sorted(pair)
        row = frames[j]
        if row[a]["id"] != owner:
            a,b = b,a
        if (row[a]["id"] != owner or keys(row[a]) | keys(row[b]) != tokens
                or dist(xy(row[a]),xy(row[b])) > .82):
            return
        if choices and (keys(row[a]) != keys(frames[j-1][choices[-1][1]])
                        or row[b]["id"] != frames[j-1][choices[-1][2]]["id"]):
            return
        choices.append((j,a,b))
    else:
        return
    if not choices or j+width > len(rows):
        return
    rival = frames[t][choices[0][2]]["id"]
    bounds = list(range(t-width, t)) + list(range(j, j+width))
    for u in bounds:
        here = _locate(rows, tokens, u)
        if len(here) != 1 or frames[u][next(iter(here))]["id"] != owner:
            return
        if any(p["id"] == rival for p in frames[u]):
            return
    x = xy(frames[t-1][next(iter(left))])
    y = xy(frames[j][next(iter(pair))])
    if dist(x,y) > .25 + 2*(j-t+1)/hz:
        return
    for u,a,b in choices:
        expected = [(l*(j-u) + r*(u-t+1))/(j-t+1) for l,r in zip(x,y)]
        # Cả hai nhóm đều phải gần đường nội suy giữa hai mốc.
        if max(dist(expected,xy(frames[u][i])) for i in (a,b)) > .82:
            return
    return choices, bounds


def refine(frames, hz, *, mode="off"):
    if mode == "off":
        return frames, []
    if type(hz) is not int or hz <= 0 or mode not in ("many","anchor","average"):
        raise ValueError("Cấu hình ghép không hợp lệ")
    rows = _prepare(frames)
    candidates = []
    for t, row in enumerate(frames):
        for p,q in combinations(row, 2):
            tokens = keys(p) | keys(q)
            if (len({c for c,_ in tokens}) != len(tokens) or mode=="many" and len(tokens)<4
                    or dist(xy(p),xy(q)) > .82):
                continue
            result = _segment(frames, rows, t, tokens, hz)
            if result:
                choices,bounds = result
                writes = {(u,i) for u,a,b in choices for i in (a,b)}
                reads = {(u,next(iter(_locate(rows,tokens,u)))) for u in bounds}
                candidates.append((choices,bounds,writes,reads))
    touches = Counter(key for _,_,write,_ in candidates for key in write)
    out = [dict(enumerate(row)) for row in frames]
    events = []
    for choices,bounds,writes,reads in candidates:
        if any(touches[k] != 1 for k in writes) or not reads.isdisjoint(touches):
            continue
        for t,a,b in choices:
            owner,other = frames[t][a],frames[t][b]
            sources = sorted([*owner["sources"],*other["sources"]])
            point = dict(owner, sources=sources)
            if mode == "average":
                for k in ("x","y"):
                    point[k] = sum(p[k]*len(p["sources"]) for p in (owner,other))/len(sources)
            out[t][a] = point
            del out[t][b]
            moves = [dict(source=list(z), target=a, supportTicks=bounds,
                          left=choices[0][0]-1, right=choices[-1][0]+1, foot=None, error=None)
                     for z in sorted(keys(other))]
            events.append(dict(t=t,origin=b,moves=moves))
    result = [list(row.values()) for row in out]
    if any(a.keys()!=b.keys() for a,b in zip(rows,_prepare(result),strict=True)):
        raise ValueError("Mất nguồn khi ghép")
    return result, sorted(events,key=lambda e:(e["t"],e["origin"]))
