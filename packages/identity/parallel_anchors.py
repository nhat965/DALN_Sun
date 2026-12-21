"""T09 · Tách nguồn trong nhóm thừa khi hai điểm chủ vẫn hiện đồng thời."""
from collections import Counter
from itertools import permutations
from math import dist

from .view_hypotheses import xy, keys, index


def _flank(rows,t,step,z,owner,hz):
    votes = []
    mixed=rows[t][z][0]
    for j in range(1,1+round(.8*hz)):
        u=t+j*step
        if not 0<=u<len(rows) or z not in rows[u] or not owner<=rows[u].keys():
            break
        group, pos = rows[u][z]
        if owner <= group:
            votes.append((u,pos))
        elif len(group)>=2 and not group&owner and group!=mixed:
            break
    return votes


def _candidate(rows,frame,t,z,i,hz):
    core=keys(frame[i])
    if len(core)<2 or z[0] in dict(core):
        return None
    a,b=(_flank(rows,t,s,z,core,hz) for s in (-1,1))
    if min(len(a),len(b))<max(2,round(.15*hz)):
        return None
    left,x=a[0]
    right,y=b[0]
    if right-left-1>round(.4*hz):
        return None
    if any(token not in rows[j] or not core<=rows[j][token][0]
           for token in core for j in range(left,right+1)):
        return None
    if dist(x,y)>.25+2*(right-left)/hz:
        return None
    pos=tuple((u*(right-t)+v*(t-left))/(right-left) for u,v in zip(x,y))
    error=dist(pos,xy(frame[i]))
    if error>.32:
        return None
    return dict(source=list(z),target=i,supportTicks=sorted(u for u,_ in a+b),
                left=left,right=right,motion=error,foot=None,error=None)


def _plans(rows,frame,t,i,hz):
    z=sorted(keys(frame[i]))
    if len(z)!=2:
        return
    owners = [j for j,p in enumerate(frame) if j!=i and len(p["sources"])>=2
              and dist(xy(frame[i]),xy(p))<=.82]
    for j,k in permutations(owners,2):
        g,h=keys(frame[j]),keys(frame[k])
        c,d=dict(g),dict(h)
        shared = c.keys()&d.keys()
        if not shared or z[0][0] not in d or z[1][0] not in c:
            continue
        pair=[_candidate(rows,frame,t,token,dest,hz) for token,dest in zip(z,(j,k))]
        if not all(pair):
            continue
        a=min(m["left"] for m in pair)
        b=max(m["right"] for m in pair)
        # Hai khóa của cùng một camera giữ hai nhóm tách biệt qua cả cửa sổ.
        def independent(cam):
            p,q=(cam,c[cam]),(cam,d[cam])
            return all(p in rows[u] and q in rows[u] and g<=rows[u][p][0] and h<=rows[u][q][0]
                       and dist(rows[u][p][1],rows[u][q][1])>.5 for u in range(a,b+1))
        if any(independent(cam) for cam in shared):
            yield dict(t=t,origin=i,moves=pair)


def partition(frames,hz,*,enabled=False):
    """Từ chối cạnh tranh, không thay đổi tọa độ chủ, không mất khóa quan sát."""
    if not enabled:
        return frames,[]
    if type(hz) is not int or hz<=0:
        raise ValueError("Sai nhịp")
    rows=index(frames)
    out,events=[],[]
    for t,frame in enumerate(frames):
        proposals=[e for i in range(len(frame)) for e in _plans(rows,frame,t,i,hz)]
        def points(e):
            return [e["origin"]]+[m["target"] for m in e["moves"]]
        degree=Counter(k for event in proposals for k in points(event))
        updated=dict(enumerate(frame))
        for event in proposals:
            if any(degree[k]!=1 for k in points(event)):
                continue
            del updated[event["origin"]]
            for move in event["moves"]:
                j=move["target"]
                p=frame[j]
                updated[j]=dict(p,sources=sorted([*p["sources"],move["source"]]))
            events.append(event)
        out.append(list(updated.values()))
    if any(a.keys()!=b.keys() for a,b in zip(rows,index(out),strict=True)):
        raise ValueError("Thay đổi nguồn")
    return out,events
