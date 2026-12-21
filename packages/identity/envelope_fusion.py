"""T16 · Thử khớp khối bao đa góc theo từng khung, không đổi nhóm."""
from collections import defaultdict
import numpy as np

from . import box_envelope as model


def scan(frames, local, rig, size):
    if not local or set(local)!=set(rig) or any(len(stream)!=len(frames) for stream in local.values()):
        raise ValueError("Khác camera hoặc nhịp")
    limits = np.array([size[0],size[1]],dtype=float)
    samples = {}
    for c in local:
        positions, rectangles, masks = [], [], []
        seen = set()
        for t,row in enumerate(local[c]):
            for k,l,u,r,v,score in row:
                if (t,k) in seen:
                    raise ValueError("Trùng khóa cục bộ")
                seen.add((t,k))
                rect = np.array([l,u,r,v],dtype=float)
                if (not np.isfinite(rect).all() or not (0<score<=1 and l<r and u<v)
                        or np.any(rect[:2]<0) or np.any(rect[2:]>limits)):
                    continue
                mask = np.r_[rect[:2]>2,rect[2:]<limits-2]
                if mask.sum()>=2:
                    positions.append((t,c,k))
                    rectangles.append(rect)
                    masks.append(mask)
        if not rectangles:
            continue
        a,b = model.sides(model.projection(rig[c]),rectangles,shape="square")
        q,rank,_ = model.fit(a,b)
        for i,key in enumerate(positions):
            mask = masks[i]
            position = None
            if (mask.all() and rank[i] and np.all(q[i,2:]>0) and np.all(q[i,:2]>=0)
                    and np.all(q[i,:2]<=rig[c].extent)):
                position = q[i,:2]
            samples[key]=(a[i,mask],b[i,mask],position)
    return samples


def refine(frames, samples, extent, *, mode="off"):
    if mode=="off":
        return frames,[]
    if mode not in ("full","partial","agree"):
        raise ValueError("Sai cấu hình")
    events = []
    out = [list(row) for row in frames]
    batches = defaultdict(list)
    for t,row in enumerate(frames):
        used = set()
        for i,p in enumerate(row):
            sources = sorted(map(tuple,p["sources"]))
            if len(set(c for c,_ in sources))!=len(sources) or not used.isdisjoint(sources):
                raise ValueError("Trùng nguồn")
            used.update(sources)
            views = [samples[t,c,k] for c,k in sources if (t,c,k) in samples]
            if mode!="partial":
                views = [item for item in views if len(item[0])==4]
            if len(views)<2:
                continue
            if mode=="agree" and any(item[2] is None for item in views):
                continue
            a,b,positions = zip(*views)
            matrix = np.vstack(a)
            batches[len(matrix)].append((t,i,matrix,np.concatenate(b),positions))
    for n in sorted(batches):
        batch=batches[n]
        fitted,valid,residual=model.fit(np.stack([z[2] for z in batch]),np.stack([z[3] for z in batch]))
        valid &= (fitted[:,2:]>0).all(1) & (fitted[:,:2]>=0).all(1) & (fitted[:,:2]<=extent).all(1)
        for idx in np.flatnonzero(valid):
            t,i,_,_,positions = batch[idx]
            xy = fitted[idx,:2]
            if mode=="agree" and max(np.linalg.norm(point-xy) for point in positions)>.15:
                continue
            p = frames[t][i]
            shift = np.linalg.norm(xy-(p["x"],p["y"]))
            if shift>.5:
                continue
            out[t][i]=dict(p,x=float(xy[0]),y=float(xy[1]))
            events.append(dict(t=t,i=i,views=len(positions),sides=n,
                               residual=float(residual[idx]),shift=float(shift)))
    return out, sorted(events,key=lambda z:(z["t"],z["i"]))
