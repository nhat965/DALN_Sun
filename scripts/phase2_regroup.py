"""C01 · Phát lại các nhóm trước lọc hỗ trợ."""
import argparse
from collections import Counter
import json
from pathlib import Path
from time import perf_counter
from types import SimpleNamespace
from unittest.mock import patch
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_audit as audit, core30_camera as camera, retail4_route
from scripts.g04_history_latency import peak_bytes
from scripts import phase2_trace as trace
from scripts.simulation.market_ai_release import sha,require
from packages.identity import pre_group as model

run=trace.run
engine=trace.engine


def config(modes):
    modules=(audit,audit.metric,camera,camera.r.ft.r,retail4_route,engine)
    return dict(driver=sha(Path(__file__)),model=sha(Path(model.__file__)),
                dependencies={p.__name__:sha(Path(p.__file__)) for p in modules},
                scoring=audit.metric.dependencies(),trace=audit.PIN,source=trace.config(),modes=list(modes),release=False)


def corrected(entry,rig,frame,block,predict):
    lookup={(obs["camera"],obs["local"]):obs["projected"] for obs in entry["observations"]}
    def observe(cam,row):
        hit=lookup[cam,row[0]]
        if hit is not None:
            return engine.n.np.asarray(hit[:2]),hit[2]
    cameras={c:SimpleNamespace(center=v.center,plane=v.plane,observe=lambda row,c=c:observe(c,row))
             for c,v in rig.items()}
    with patch.object(engine.n.f,"group",lambda points:block):
        items,features=next(engine.n.observations(cameras,{c:[r] for c,r in frame.items()}))
    values=list(map(float,predict(features))) if items else []
    return [dict(x=float(xy[0]),y=float(xy[1]),sources=list(map(list,s)),logit=v)
            for (xy,s),v in zip(items,values,strict=True)]


def prepare(data,rig,local,hz,mode,predict,history,method):
    changes,frames=[],[]
    for t,entry in enumerate(data):
        original=entry["groups"]
        groups=model.sources(original)
        pts=[((o["camera"],o["local"]),o["projected"][:2],o["projected"][2])
             for o in entry["observations"] if o["projected"] is not None]
        denied=method(groups,history,t,hz,mode)
        revised=original
        if denied or mode=="off" and t%hz==0:
            block=model.regroup(pts,engine.n.f.MERGE_METRES,denied)
            frame={c:v[t] for c,v in local.items()}
            revised=corrected(entry,rig,frame,block,predict)
            if not denied:
                require(revised==original,"Lệch logit, vị trí hoặc nguồn")
            else:
                old=[tuple(z) for g in original for z in g["sources"]]
                new=[tuple(z) for g in revised for z in g["sources"]]
                require(Counter(old)==Counter(new),"Mất nguồn trước lọc")
                changes.append(dict(t=t,banned=[sorted(map(list,b)) for b in sorted(denied,key=sorted)],
                                    revised=revised))
        frames.append([dict(x=g["x"],y=g["y"],sources=g["sources"]) for g in revised if g["logit"]>=0])
    return frames,changes


def replay(folder,key,entry,modes,method):
    local,rig,control,meta=run.inputs(key)
    local=trace.ledger.ordered(rig,local,entry["frames"])
    require(meta==entry["meta"],"Khác dữ liệu")
    hz=meta["fps"]
    data=list(trace.stream(folder,key,entry))
    history=model.index([model.sources(e["groups"]) for e in data])
    predict=engine.predictor("full",audit.read(engine.ft.OUT/"fit.json",trace.source.CORE["fit"]))
    _,links=trace.source.baseline.gt.tr.load("combined")
    for mode in modes:
        start=perf_counter()
        frames,log=prepare(data,rig,local,hz,mode,predict,history,method)
        split=perf_counter()
        require(hz==camera.FPS,"Tần số khác đối chứng")
        groups=[[(engine.n.np.asarray((p["x"],p["y"])),tuple(map(tuple,p["sources"])))
                 for p in row] for row in frames]
        with patch.object(engine.e,"START",meta["start"]):
            prior=camera.temporal(groups)
        paired=run.paired(frames,prior)
        if mode=="off":
            require(paired==run.paired(frames,control),"Lệch ID đầu vào")
        result,events=run.model.g04_main.replay(paired,hz,links,mode="duel")
        end=perf_counter()
        for row in result:
            run.model.check_frame(row)
        yield mode,result,dict(edits=log,duels=events),[split-start,end-split]


def predict(root,out,modes,method,spec):
    folder=root/"A01"
    parent=audit.checked(folder)
    out.mkdir(exist_ok=False)
    index,perf={},{}
    with patch.object(engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")), \
            patch.object(audit.metric.audit,"references",side_effect=RuntimeError("Cấm nhãn")):
        for key,entry in parent["index"].items():
            sub=out/key
            sub.mkdir()
            files,events,times={},{},{}
            for m,rows,log,seconds in replay(folder,key,entry,modes,method):
                files[m]=run.publish(sub/(m+".json"),rows)
                events[m]=run.publish(sub/(m+"-events.json"),log)
                times[m]=seconds
                if m=="off":
                    require(files[m]==entry["duel"],"Khác Duel")
                print(key,m,len(log["edits"]),flush=True)
            index[key]=dict(files=files,events=events)
            perf[key]=times
    require(spec==config(modes),"Thay mã")
    run.publish(out/"timing.json",dict(times=perf,peakBytes=peak_bytes()))
    print(run.publish(out/"seal.json",dict(config=spec,index=index)))


def score(root,out,pin,modes,spec,settings=config):
    require(settings(modes)==spec,"Đổi cấu hình trước chấm")
    seal=audit.read(out/"seal.json",pin)
    require(seal["config"]==spec and tuple(seal["index"])==trace.KEYS,"Lệch cấu hình")
    parent=audit.checked(root/"A01")
    for key,r in seal["index"].items():
        require(list(r["files"])==list(modes) and r["files"]["off"]==parent["index"][key]["duel"],
                "Khác đối chứng")
        for mode in modes:
            require(sha(out/key/(mode+".json"))==r["files"][mode]
                    and sha(out/key/(mode+"-events.json"))==r["events"][mode],"Khác đầu ra")
    results={}
    for key,r in seal["index"].items():
        inputs=audit.metric.cohort(key)
        results[key]={}
        for m in modes:
            data=audit.read(out/key/(m+".json"),r["files"][m])
            trial=audit.metric.metric(data,*inputs)
            if m=="off":
                control=trial
            item=dict(trial[0],vsDuel=audit.metric.contrast(control,trial))
            results[key][m]=item
            print(key,m,*[item["metrics"][z] for z in ("switches","idtp","strictMixed","missing","other")],flush=True)
    require(spec==settings(modes),"Thay mã")
    print(run.publish(out/"metrics.json",dict(seal=pin,results=results,release=False)))


def main(modes=model.MODES,method=model.blocked):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--score")
    args=p.parse_args()
    engine.torch.set_num_threads(1)
    spec=config(modes)
    if args.score:
        score(args.root,args.out,args.score,modes,spec)
    else:
        predict(args.root,args.out,modes,method,spec)


if __name__=="__main__":
    main()
