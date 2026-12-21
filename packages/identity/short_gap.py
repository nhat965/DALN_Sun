"""Nghiên cứu T10, quyết định lại mã cho một khe có bằng chứng hai phía."""
from collections import Counter
from itertools import combinations
from math import dist

from .view_hypotheses import keys, xy
from .source_restart import _index


def _support(index,owner,other,first,step,hz,pair):
    own=other_count=third=0
    for j in range(first,first+step*max(2,round(.8*hz)),step):
        if j<0 or j>=len(index) or not pair<=index[j].keys():
            break
        names={index[j][z] for z in pair}
        if len(names)>1:
            third+=1
        elif owner in names:
            own+=1
        elif other in names:
            other_count+=1
        else:
            break
    return [own,other_count,third]


def _search(frames, hz, mode):
    owners=[]
    names=[]
    for frame in frames:
        _index(frame)
        owners.append({z:p["id"] for p in frame for z in keys(p)})
        row={p["id"]:p for p in frame}
        if len(row)!=len(frame) or not all(type(k) is str and k for k in row):
            raise ValueError("Trùng hoặc thiếu ID")
        names.append(row)
    for a,left in enumerate(names[:-2]):
        for owner in sorted(left.keys()-names[a+1].keys()):
            b=next((j for j in range(a+2,min(len(frames),a+2+max(1,round(hz*.2))))
                    if owner in names[j]),None)
            if b is None:
                continue
            first,last=left[owner],names[b][owner]
            shared=keys(first)&keys(last)
            if len(shared)<2 or dist(xy(first),xy(last))>.15+2*(b-a)/hz:
                continue
            candidates=[]
            for rival,p in names[a+1].items():
                if rival in left or rival in names[b] or not shared&keys(p):
                    continue
                if any(rival not in names[j] for j in range(a+1,b)):
                    continue
                common=shared.intersection(*(keys(names[j][rival]) for j in range(a+1,b)))
                if len(common)<2:
                    continue
                error=max(dist(xy(names[j][rival]),
                       [(u*(b-j)+v*(j-a))/(b-a) for u,v in zip(xy(first),xy(last))])
                       for j in range(a+1,b))
                if error>.35:
                    continue
                candidates.append((rival,common,error))
            if len(candidates)!=1:
                continue
            rival,common,error=candidates[0]
            pairs=[]
            for tokens in combinations(sorted(common),2):
                count=[_support(owners,owner,rival,t,d,hz,set(tokens)) for t,d in ((a,-1),(b,1))]
                if not all(n>=max(2,round(.2*hz)) and n>=2*(m+r) for n,m,r in count):
                    continue
                if mode=="exclusive" and any(m+r for n,m,r in count):
                    continue
                pairs.append(dict(sources=[list(k) for k in tokens],votes=count))
            if pairs:
                yield dict(first=a+1,last=b-1,owner=owner,rival=rival,error=error,pairs=pairs)


def _veto(frames,edits,mode):
    # Mỗi cạnh được kiểm cho từng nguồn riêng biệt, cả trước và sau.
    locations={}
    for t,frame in enumerate(frames):
        for p in frame:
            for z in keys(p):
                locations.setdefault(z,[]).append((t,p["id"]))
    for e in edits:
        a,b=e["first"],e["last"]
        inside=[(t,keys(p)) for t in range(a,b+1) for p in frames[t] if p["id"]==e["rival"]]
        sources=set().union(*(s for _,s in inside))
        safe=True
        for z in sources:
            ticks=[t for t,s in inside if z in s]
            before=[(j,k) for j,k in locations[z] if j<a]
            after=[(j,k) for j,k in locations[z] if j>b]
            if mode=="strict" and len(ticks)!=b-a+1:
                safe=False
            for edge,side in ((ticks[0],before[-1:]),(ticks[-1],after[:1])):
                if mode=="strict":
                    if not side or abs(side[0][0]-edge)!=1 or side[0][1]!=e["owner"]:
                        safe=False
                elif side and abs(side[0][0]-edge)>1 and side[0][1]==e["rival"]:
                    safe=False
        if safe:
            yield e


def refine(frames,hz,*,mode="off"):
    """Chỉ đổi mã của đoạn bên trong hai mốc, giữ nguyên toàn bộ quan sát."""
    if mode=="off":
        return frames,[]
    if type(hz) is not int or hz<=0 or mode not in ("exclusive","majority","gap","strict"):
        raise ValueError("Sai cấu hình")
    proposals=list(_search(frames,hz,mode))
    def touched(e):
        return {(j,k) for j in range(e["first"]-1,e["last"]+2) for k in (e["owner"],e["rival"])}
    touches=Counter(k for e in proposals for k in touched(e))
    edits=[e for e in proposals if all(touches[k]==1 for k in touched(e))]
    if mode in ("gap","strict"):
        edits=list(_veto(frames,edits,mode))
    changes={(j,e["rival"]):e["owner"] for e in edits for j in range(e["first"],e["last"]+1)}
    out=[[dict(p,id=changes.get((t,p["id"]),p["id"])) for p in frame] for t,frame in enumerate(frames)]
    if any(len(set(p["id"] for p in r))!=len(r) for r in out):
        raise ValueError("Va chạm mã")
    return out,edits
