"""C04 · Hoán đổi đoạn. Đầu vào tách theo phiên, chỉ dùng sau khi đã khóa."""
import argparse
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from packages.identity import interval_exchange as model
from scripts import phase2_regroup as base
from scripts.simulation.market_ai_release import require,sha

audit,trace,run=base.audit,base.trace,base.run


def spec():
    return dict(driver=sha(Path(__file__)),model=sha(Path(model.__file__)),modes=list(model.MODES),
                tracking=base.config(base.model.MODES),t50=audit.T50,release=False)


def inputs(root,previous):
    first=audit.checked(root/"A01")
    old=audit.read(previous/"T50"/"seal.json",audit.T50)
    for key,entry in first["index"].items():
        yield key,"duel",root/"A01"/key/"duel.json",entry["duel"],entry["meta"]
        if key in trace.KEYS[:2]:
            yield key,"T50",previous/"T50"/key/"covered.json",old["index"][key]["files"]["covered"],entry["meta"]


def predict(root,previous,out):
    settings=spec()
    out.mkdir(exist_ok=False)
    index,times={},{}
    with patch.object(trace.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")), \
            patch.object(audit.metric.audit,"references",side_effect=RuntimeError("Cấm nhãn")):
        for key,arm,path,pin,meta in inputs(root,previous):
            folder=out/key/arm
            folder.mkdir(parents=True)
            original=audit.read(path,pin)
            require(len(original)==meta["stop"]-meta["start"],"Sai đồng hồ")
            for row in original:
                run.model.check_frame(row)
            results={}
            timing={}
            for mode in model.MODES:
                start=perf_counter()
                rows,events=model.interval(original,meta["fps"],mode)
                timing[mode]=perf_counter()-start
                for old,new in zip(original,rows,strict=True):
                    run.model.check_frame(new)
                    require({p["id"] for p in old}=={p["id"] for p in new}
                            and all(dict(a,id=b["id"])==b for a,b in zip(old,new,strict=True)),"Đổi nhóm")
                output=run.publish(folder/(mode+".json"),rows)
                if mode=="off":
                    require(output==pin,"Sai đối chứng")
                results[mode]=dict(sha=output,events=events)
                print(key,arm,mode,len(events),flush=True)
            index.setdefault(key,{})[arm]=results
            times.setdefault(key,{})[arm]=timing
    require(settings==spec(),"Thay cấu hình")
    run.publish(out/"timing.json",dict(times=times,peakBytes=base.peak_bytes()))
    print(run.publish(out/"seal.json",dict(config=settings,index=index)))


def score(root,previous,out,pin):
    settings=spec()
    seal=audit.read(out/"seal.json",pin)
    require(seal["config"]==settings,"Sai mã")
    for key,arm,_,control,_ in inputs(root,previous):
        r=seal["index"][key][arm]
        require(r["off"]["sha"]==control,"Sai đối chứng")
        for mode in model.MODES:
            require(sha(out/key/arm/(mode+".json"))==r[mode]["sha"],"Sai dự đoán")
    results={}
    for key in trace.KEYS:
        cohort=audit.metric.cohort(key)
        results[key]={}
        for arm in (("duel","T50") if key in trace.KEYS[:2] else ("duel",)):
            group=results[key][arm]={}
            cache={}
            for mode in model.MODES:
                digest=seal["index"][key][arm][mode]["sha"]
                if digest not in cache:
                    rows=audit.read(out/key/arm/(mode+".json"),digest)
                    cache[digest]=audit.metric.metric(rows,*cohort)
                if mode=="off":
                    before=cache[digest]
                trial=cache[digest]
                group[mode]=dict(trial[0],vsControl=audit.metric.contrast(before,trial))
                m=trial[0]["metrics"]
                print(key,arm,mode,m["switches"],m["idtp"],m["missing"],m["other"],flush=True)
    require(settings==spec(),"Sai mã")
    print(run.publish(out/"metrics.json",dict(seal=pin,results=results,release=False)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for field in ("root","previous","out"):
        p.add_argument(field,type=Path)
    p.add_argument("--score")
    args=p.parse_args()
    trace.engine.torch.set_num_threads(1)
    if args.score:
        score(args.root,args.previous,args.out,args.score)
    else:
        predict(args.root,args.previous,args.out)
