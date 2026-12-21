"""T26 · Truy dấu can thiệp Duel theo nguồn. Kiểm nhóm bằng tia đáy không sửa XY."""
from math import dist, isfinite
from .split_interval import _prepare
from .view_hypotheses import keys


def protected(duel, base, events):
    a,b = _prepare(duel),_prepare(base)
    if any(u.keys()!=v.keys() for u,v in zip(a,b,strict=True)):
        raise ValueError("Khác nguồn quan sát")
    blocked=set()
    for e in events:
        t,i=e["t"],e["i"]
        if type(t) is not int or type(i) is not int or not 0<=t<len(duel) or not 0<=i<len(duel[t]):
            raise ValueError("Thiếu can thiệp gốc")
        blocked.update((t,b[t][k]) for k in keys(duel[t][i]))
    return [dict(t=t,i=i) for t,i in sorted(blocked)]


def expand(base, joins, *, feet=None):
    changes=[]
    for event in joins:
        lo,hi=event["first"],event["last"]
        if not 0<lo<=hi<len(base)-1:
            raise ValueError("Đoạn thiếu mốc")
        actions=[]
        for t in range(lo,hi+1):
            row=base[t]
            ids={p["id"]:i for i,p in enumerate(row)}
            i,j=ids[event["other"]],ids[event["owner"]]
            z,=keys(row[i])
            if feet is not None:
                allies=keys(row[j])
                if not all(_agree(feet[u],z,allies) for u in range(lo-1,hi+2)):
                    break
            m=dict(source=list(z),target=j,supportTicks=[lo-1,hi+1],left=lo-1,right=hi+1,
                   foot=None,error=None)
            actions.append(dict(t=t,origin=i,moves=[m]))
        else:
            changes.extend(actions)
    return changes


def _agree(samples,z,allies):
    if z not in samples or not all(map(isfinite,samples[z])):
        return False
    points=[samples[k] for k in allies if k in samples]
    return bool(points) and all(dist(samples[z],p)<=.25 for p in points)
