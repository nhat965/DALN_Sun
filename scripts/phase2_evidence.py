"""A03 · Bản ghi nguyên nhân loại và trích đoạn minh họa sau chấm."""
import argparse
from collections import Counter,defaultdict
from itertools import combinations
from math import dist
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_audit as audit
from scripts.simulation.market_ai_release import require,sha

trace=audit.driver
metric=audit.metric
A02="4387ab8ae390077f136eb590de036c7677dc32252812f5a5cb208b86d5e81522"


def rejected(cam,obs):
    row=[obs["local"],*obs["box"],obs["score"]]
    require(cam.observe(row) is None,"Sai đường lọc")
    l,y,r,b=obs["box"]
    if r<=0 or l>=640 or b<=0 or y>=360:
        return "raster"
    if obs["foot"] is None:
        return "ray"
    if trace.engine.n.f.Camera.observe(cam,row) is None:
        return "base_floor"
    require(trace.engine.m.OcclusionCamera.observe(cam,row) is not None,"Không có điểm thay thế")
    return "retail_extent"


def inspect(data,rig,votes):
    counts=defaultdict(Counter)
    for d,tags in zip(data,votes,strict=True):
        seen={tags.get(tuple(z)) for g in d["groups"] if g["logit"]>=0 for z in g["sources"]}
        for obs in d["observations"]:
            if obs["projected"] is not None:
                continue
            cam=obs["camera"]
            c=counts[cam]
            c["lost"]+=1
            c[rejected(rig[cam],obs)]+=1
            if obs["foot"] is not None:
                x,y=obs["foot"]
                c["raw_x_negative"]+=int(x<0)
                c["raw_y_over"]+=int(y>rig[cam].extent[1])
                c["raw_both"]+=int(x<0 and y>rig[cam].extent[1])
            c["top_clipped"]+=int(obs["box"][1]<=2)
            owner=tags.get((cam,obs["local"]))
            if owner is not None:
                c["with_vote"]+=1
                c["also_kept"]+=int(owner in seen)
    return counts


def example(rows,data,inputs):
    meta,truth,_,tags=inputs
    matched=[metric.audit.matches(frame,actual,t) for t,(frame,actual) in enumerate(zip(rows,truth,strict=True))]
    lookup=[{a:i for i,a in pairs.items()} for pairs in matched]
    actors=sorted({p["id"] for row in truth for p in row})
    steps=10*meta["fps"]
    candidates=[]
    for t in range(0,len(rows)-steps,steps):
        for actor,i in lookup[t].items():
            gid=rows[t][i]["id"]
            seq=[]
            prev=None
            for k in range(t,t+steps+1):
                idx=lookup[k].get(actor)
                p=rows[k][idx] if idx is not None else None
                occupied=next((j for j,q in enumerate(rows[k]) if q["id"]==gid),None)
                state=("missing" if occupied is None else "unpaired" if occupied not in matched[k]
                       else "same" if occupied==idx else "other")
                item=dict(t=k,state=state,change=False,mixed=False)
                if p:
                    z=list(map(tuple,p["sources"]))
                    valid={tags[k].get(s) for s in z}-{None}
                    g=[g for g in data[k]["groups"] if g["logit"]>=0][idx]
                    require(g["sources"]==p["sources"],"Sai nhóm minh họa")
                    xy=[o["projected"][:2] for o in data[k]["observations"] if (o["camera"],o["local"]) in z]
                    item.update(gid=p["id"],xy=[p["x"],p["y"]],sources=z,support=g["logit"],
                                spread=max((dist(a,b) for a,b in combinations(xy,2)),default=None),
                                mixed=len(valid)>1,change=prev is not None and prev!=p["id"])
                seq.append(item)
                prev=p["id"] if p else None
            if any(v["state"]=="missing" for v in seq) and any(v["mixed"] and v["change"] for v in seq):
                candidates.append((sum(v["change"] and v["mixed"] for v in seq),t,actors.index(actor),seq))
    require(candidates,"Thiếu cửa sổ minh họa")
    _,t,index,seq=max(candidates,key=lambda r:r[0])
    return dict(first=t,trajectory=f"P{index+1:02d}",series=seq)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    root=args.root
    audit.driver.engine.torch.set_num_threads(1)
    first=audit.checked(root/"A01")
    a02=audit.read(root/"A02-audit.json",A02)
    results={}
    for key,entry in first["index"].items():
        data=list(trace.stream(root/"A01",key,entry))
        inputs=metric.cohort(key)
        _,rig,_,meta=trace.run.inputs(key)
        require(meta==entry["meta"],"Sai phiên")
        stats=inspect(data,rig,inputs[-1])
        for c,v in a02["results"][key]["diagnosis"]["cameras"].items():
            require(v.get("noProjection",0)==stats[int(c)]["lost"],"Sai thống kê A02")
        results[key]=dict(cameras=stats)
        if key=="64am-retail_1":
            rows=audit.read(root/"A01"/key/"duel.json",entry["duel"])
            results[key]["example"]=example(rows,data,inputs)
        print(key,dict(stats[3]),flush=True)
    require(not args.out.exists(),"Đã có tệp")
    print(trace.run.publish(args.out,dict(a02=A02,results=results,driver=sha(Path(__file__)),release=False)))


if __name__=="__main__":
    main()
