"""T12 · Chuyển cặp neo qua một cạnh có quan sát chung, ngoại tuyến."""
from collections import defaultdict
from itertools import combinations
from math import dist

from . import tracklet_boundary as boundary


def _side(ledger,t,step,owner,pair,hz):
    yes=seen=0
    for j in range(t,t+step*2*hz,step):
        if not pair<=ledger[j].keys():
            break
        seen+=1
        yes+=int(all(ledger[j][z]==owner for z in pair))
    if yes<max(2,round(.4*hz)) or 3*yes<2*seen:
        return 0
    return yes


def _candidate(ledger,tracks,t,a,b,shared,hz,cut):
    x,y=tracks[a],tracks[b]
    distance=dist(x[t-1][1],y[t][1])
    if distance>.15+2/hz:
        return None
    eligible={k for k in shared if not any(t-2*hz<=j<t+2*hz for j in cut.get(k,()))}
    if len(eligible)<3:
        return None
    pairs=list(combinations(sorted(eligible),2))
    left={z:_side(ledger,t-1,-1,a,set(z),hz) for z in pairs}
    right={z:_side(ledger,t,1,b,set(z),hz) for z in pairs}
    votes=[]
    for before,l in left.items():
        for after,r in right.items():
            if l and r and len(set(before)&set(after))==1:
                votes.append(dict(past=l,future=r,left=[list(k) for k in before],
                                  right=[list(k) for k in after]))
    if not votes:
        return None
    return dict(t=t,old=a,new=b,crossing=len(shared),distance=distance,votes=votes,
                strength=max(min(v["past"],v["future"]) for v in votes))


def _eligible(proposals,tracks,hz):
    """Xác nhận độ dài trong một cặp. Không xóa cạnh cạnh tranh của cặp khác."""
    groups=defaultdict(list)
    for e in proposals:
        groups[e["old"],e["new"]].append(e)
    result=[]
    for (a,b),group in groups.items():
        if max(e["t"] for e in group)-min(e["t"] for e in group)>hz:
            result.extend(group)
            continue
        valid=[]
        for e in group:
            t=e["t"]
            first=boundary._reach(tracks[a],t-1,-1,hz)
            last=boundary._reach(tracks[b],t,1,hz)
            if t-first>=2*hz and last-t+1>=2*hz:
                valid.append(e)
        # Nếu không có mốc đạt, giữ cặp để _select còn thấy mọi đối thủ.
        result.extend(valid or group)
    return result


def _guard(frames,tracks,e,hz,mode,local):
    t=e["t"]
    if mode=="long":
        return min(sum(e["first"]<=j<t for j in tracks[e["old"]]),
                   sum(t<=j<=e["last"] for j in tracks[e["new"]]))>=10*hz
    if mode=="quorum":
        return e["crossing"]>=4
    if mode=="boxes":
        from .source_restart import _intact, _iou
        if not local or any(len(v)!=len(frames) for v in local.values()):
            raise ValueError("Cần luồng cục bộ khớp phiên")
        common=tracks[e["old"]][t-1][0]&tracks[e["new"]][t][0]
        valid=[]
        for c,key in sorted(common):
            if c not in local:
                raise ValueError("Thiếu camera")
            boxes=[]
            for j in (t-1,t):
                matches=[b for b in local[c][j] if b[0]==key]
                if len(matches)!=1:
                    raise ValueError("Thiếu hoặc trùng hộp")
                boxes.append(matches[0])
            if all(_intact(b) for b in boxes) and _iou(*boxes)>=.5:
                valid.append(c)
        e["intact"]=valid
        return len(valid)>=2
    return True


def refine(frames,hz,cuts=(),*,mode="off",protected=(),local=None):
    if mode=="off":
        return frames,[]
    if mode not in ("component","original_edges","checked","checked_edges","long","quorum","boxes") or type(hz) is not int or hz<=0:
        raise ValueError("Sai cấu hình")
    ledger,tracks=boundary._ledger(frames)
    cut=defaultdict(list)
    for event in cuts:
        t=event["t"]
        z=tuple(event["source"])
        if (type(t) is not int or not 0<t<len(ledger) or len(z)!=2 or type(z[0]) is not int
                or type(z[1]) is not str or z not in ledger[t]):
            raise ValueError("Mốc cắt sai")
        cut[z].append(t)
    proposals=[]
    for t in range(2*hz,len(ledger)-2*hz+1):
        left,right=ledger[t-1],ledger[t]
        changes=defaultdict(set)
        for z in left.keys()&right.keys():
            a,b=left[z],right[z]
            if a!=b and a not in protected and b not in protected:
                changes[a,b].add(z)
        for (a,b),shared in sorted(changes.items()):
            candidate=_candidate(ledger,tracks,t,a,b,shared,hz,cut)
            if candidate:
                proposals.append(candidate)
    if mode not in ("component","original_edges"):
        proposals=_eligible(proposals,tracks,hz)
    events=boundary._select(proposals,tracks,hz,False)
    events=[e for e in events if _guard(frames,tracks,e,hz,mode,local)]
    if mode not in ("component","checked"):
        for e in events:
            e["component"]=[e["first"],e["last"]]
            e["first"]=min(tracks[e["old"]])
            e["last"]=max(tracks[e["new"]])
    return boundary._apply(frames,tracks,events),events
