"""T17 · Chỉ hiệu chỉnh XY sau Duel ở vùng không cạnh tranh, không nối ID."""
from math import dist
from .view_hypotheses import keys, xy
from . import envelope_fusion


def _isolated(before, after, i):
    # Khoảng cách cũ trừ tổng độ dịch là cận dưới ứng với mọi hệ số hòa trộn.
    old = xy(before[i])
    motion = dist(old, xy(after[i]))
    for j,(p,q) in enumerate(zip(before,after,strict=True)):
        if i!=j and dist(old,xy(p))<=1.0+motion+dist(xy(p),xy(q)):
            return False
    return True


def filter_points(frames, revised, events, samples, *, mode):
    if mode not in ("isolated","temporal","blend"):
        raise ValueError("Phương án không hợp lệ")
    indices = [{p["id"]:i for i,p in enumerate(r)} for r in frames]
    out = [list(row) for row in frames]
    candidates = {(e["t"],e["i"]) for e in events}
    if len(candidates)!=len(events) or any(len(idx)!=len(row) for idx,row in zip(indices,frames)):
        raise ValueError("Trùng mã hoặc đề xuất")
    accepted = []
    for event in events:
        t,i = event["t"],event["i"]
        p,q = frames[t][i],revised[t][i]
        if dict(p,x=q["x"],y=q["y"])!=q:
            raise ValueError("Thay mã hoặc nguồn ngoài phạm vi")
        if not _isolated(frames[t],revised[t],i):
            continue
        if mode!="isolated":
            if t==0 or t+1>=len(frames):
                continue
            shared = set(keys(p))
            for j in (t-1,t,t+1):
                k=indices[j].get(p["id"])
                if (j,k) not in candidates:
                    shared.clear()
                    break
                shared &= {z for z in keys(frames[j][k]) if (j,*z) in samples
                           and samples[j,*z][2] is not None}
            if len(shared)<2:
                continue
        weight=.5 if mode=="blend" else 1.
        a,b=(x+weight*(y-x) for x,y in zip(xy(p),xy(q)))
        out[t][i]=dict(p,x=a,y=b)
        accepted.append(dict(event,weight=weight))
    return out,accepted


def refine(frames, samples, extent, *, mode="off"):
    if mode=="off":
        return frames,[]
    revised,events=envelope_fusion.refine(frames,samples,extent,mode="agree")
    return filter_points(frames,revised,events,samples,mode=mode)
