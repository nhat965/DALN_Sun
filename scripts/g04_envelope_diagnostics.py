"""D02 · So sánh định vị từ bao hộp trên dự đoán đã khóa và hộp tham chiếu."""
import argparse
from collections import defaultdict
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]

import numpy as np
from scripts import g04_spatial_diagnostics as d
from scripts.simulation.market_ai_release import sha, require
from packages.identity import box_envelope as model


def metrics(values):
    return d.quantiles(list(values))


def measure(view, items):
    if not items:
        return dict(n=0)
    boxes,xy,feet=map(np.asarray,zip(*items))
    x = model.projection(view)
    raw = np.linalg.norm(feet-xy,axis=1)
    out = dict(n=len(boxes),foot=metrics(raw))
    for shape,radius,name in (("square",None,"square"), ("circle",None,"circle"),
                              ("square",.5,"reported")):
        a,b=model.sides(x,boxes,shape=shape)
        q,rank,rmse=model.fit(a,b,radius=radius)
        valid=rank & (q[:,2:]>0).all(1) & (q[:,:2]>=0).all(1) & (q[:,:2]<=view.extent).all(1)
        err=np.linalg.norm(q[:,:2]-xy,axis=1)
        out[name]=dict(valid=int(valid.sum()),singular=int((~rank).sum()),
                       coverage=float(valid.mean()),pairedFoot=metrics(raw[valid]),
                       pairedXY=metrics(err[valid]),allFallback=metrics(np.where(valid,err,raw)),
                       width=metrics(2*q[valid,3]),residual=metrics(rmse[valid]))
    return out


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("parent",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    driver=d.driver
    files=driver.reference(args.parent,"duel")
    script=sha(Path(__file__))
    module=sha(Path(model.__file__))
    results={}
    for key in ("retail0-a","64am-retail_1"):
        require(key in files,"Sai tập")
        local,rig,_,meta=driver.run.inputs(key)
        refs,boxes=d.audit.references(key)
        tags=d.audit.votes(local,boxes)
        arms={}
        for camera,stream in local.items():
            sources=defaultdict(list)
            for rows,votes,all_gt,ref in zip(stream,tags,boxes,refs,strict=True):
                gt={str(k):v for k,v in all_gt[camera].items()}
                require(len(gt)==len(all_gt[camera]),"Trùng mã hộp")
                coords={r["id"]:(r["x"],r["y"]) for r in ref}
                for who,box in gt.items():
                    if who in coords and box[1]>2:
                        _,q=d.project(rig[camera],box,640,360)
                        if q is not None:
                            sources["reference"].append((box,coords[who],q))
                for k,*raw in rows:
                    who=votes.get((camera,k))
                    if who not in coords or raw[1]<=2:
                        continue
                    _,q=d.project(rig[camera],raw[:4],640,360)
                    if q is not None:
                        sources["tracker"].append((raw[:4],coords[who],q))
            arms[str(camera)]={kind:measure(rig[camera],src) for kind,src in sources.items()}
        results[key]=dict(meta=meta,arms=arms)
        print(key,{k:v.get("tracker",{}).get("n",0) for k,v in arms.items()},flush=True)
    require(script==sha(Path(__file__)) and module==sha(Path(model.__file__)), "Mã đã thay đổi")
    print(driver.run.publish(args.out,dict(parent=driver.PARENT,script=script,module=module,
          audit=sha(Path(d.__file__)),results=results,units="m",input="real",reference="reconstructed",
          physicalAccuracy=None,physicalSyncVerified=False,training=False,release=False)))


if __name__=="__main__":
    main()
