"""C06 · Lịch sử chủ nguồn quanh đoạn vắng, ngoại tuyến."""
import argparse
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_bridge as c5
from scripts.simulation.market_ai_release import require,sha

PIN="fbdaf6fdb5a041980a7ebc5891abe2b93f91392cb5b00dab21d8e35c39dbe266"
MODES=("off","before","both","buffer")
audit,run=c5.audit,c5.run


def stable(owners,sources,target,hz):
    for token in sources:
        labels=[r[tuple(token)] for r in owners if tuple(token) in r]
        if labels.count(target)<max(3,round(.4*hz)) or 3*labels.count(target)<2*len(labels):
            return False
    return True


def apply(rows,events,hz,mode="off"):
    require(mode in MODES and type(hz) is int and hz>0,"Sai cấu hình")
    if mode=="off":
        return rows,[]
    owners=[{tuple(z):p["id"] for p in row for z in p["sources"]} for row in rows]
    ids=[{p["id"] for p in row} for row in rows]
    changes={}
    kept=[]
    for e in events:
        l,r=e["left"],e["right"]
        a,b=e["target"],e["donor"]
        require(0<=l<r-1<r<len(rows) and a in ids[l]&ids[r] and b not in ids[l]|ids[r]
                and len(e["sources"])>=2 and all(a not in ids[t] and b in ids[t] for t in range(l+1,r)),
                "Khác bằng chứng")
        start,stop=max(0,l-hz+1),r+hz
        if not stable(owners[start:l+1],e["sources"],a,hz):
            continue
        if mode!="before" and not stable(owners[r:stop],e["sources"],a,hz):
            continue
        if mode=="buffer" and any(b in keys for keys in ids[start:l]+ids[r+1:stop]):
            continue
        for i in range(l+1,r):
            require((i,b) not in changes,"Dùng lại nguồn")
            changes[i,b]=a
        kept.append(e)
    return [[dict(p,id=changes.get((t,p["id"]),p["id"])) for p in frame]
            for t,frame in enumerate(rows)],kept


def config():
    return dict(driver=sha(Path(__file__)),parent=PIN,prior=c5.spec(),modes=list(MODES),release=False)


def predict(root,out):
    spec=config()
    source=audit.read(root/"C05"/"seal.json",PIN)
    require(source["config"]==spec["prior"],"Khác mã C05")
    out.mkdir(exist_ok=False)
    results,times={},{}
    with patch.object(c5.parent.trace.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")), \
            patch.object(audit.metric.audit,"references",side_effect=RuntimeError("Cấm nhãn")):
        for key,r in source["index"].items():
            for arm,item in r.items():
                folder=out/key/arm
                folder.mkdir(parents=True)
                data=audit.read(root/"C05"/key/arm/"off.json",item["off"]["sha"])
                result=results.setdefault(key,{})[arm]={}
                timing=times.setdefault(key,{})[arm]={}
                for mode in MODES:
                    start=perf_counter()
                    rows,edits=apply(data,item["two"]["events"],run.CFG["fps"],mode)
                    timing[mode]=perf_counter()-start
                    for previous,row in zip(data,rows,strict=True):
                        run.model.check_frame(row)
                        require(all(dict(p,id=q["id"])==q for p,q in zip(previous,row,strict=True)),"Đổi điểm")
                    stamp=run.publish(folder/(mode+".json"),rows)
                    if mode=="off":
                        require(stamp==item["off"]["sha"],"Sai đối chứng")
                    result[mode]=dict(sha=stamp,events=edits)
                    print(key,arm,mode,len(edits),flush=True)
    require(spec==config(),"Đổi cấu hình")
    run.publish(out/"timing.json",dict(times=times,peakBytes=c5.parent.base.peak_bytes()))
    print(run.publish(out/"seal.json",dict(config=spec,index=results)))


def score(root,out,pin):
    spec=config()
    source=audit.read(root/"C05"/"seal.json",PIN)
    seal=audit.read(out/"seal.json",pin)
    require(seal["config"]==spec and tuple(seal["index"])==c5.parent.trace.KEYS,"Sai niêm phong")
    for key,r in source["index"].items():
        require(r.keys()==seal["index"][key].keys(),"Sai phiên")
        for arm,item in r.items():
            modes=seal["index"][key][arm]
            require(modes["off"]["sha"]==item["off"]["sha"],"Sai đối chứng")
            for mode in MODES:
                require(sha(out/key/arm/(mode+".json"))==modes[mode]["sha"],"Sai dự đoán")
    results={}
    for key,r in seal["index"].items():
        cohort=audit.metric.cohort(key)
        for arm,items in r.items():
            cache={}
            result=results.setdefault(key,{})[arm]={}
            for mode in MODES:
                digest=items[mode]["sha"]
                if digest not in cache:
                    rows=audit.read(out/key/arm/(mode+".json"),digest)
                    cache[digest]=audit.metric.metric(rows,*cohort)
                trial=cache[digest]
                if mode=="off":
                    control=trial
                result[mode]=dict(trial[0],vsControl=audit.metric.contrast(control,trial))
                m=trial[0]["metrics"]
                print(key,arm,mode,m["switches"],m["idtp"],m["other"],m["missing"],flush=True)
    require(spec==config(),"Sai mã")
    print(run.publish(out/"metrics.json",dict(seal=pin,results=results,release=False)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--score")
    args=p.parse_args()
    c5.parent.trace.engine.torch.set_num_threads(1)
    if args.score:
        score(args.root,args.out,args.score)
    else:
        predict(args.root,args.out)
