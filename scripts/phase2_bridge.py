"""C05 · So sánh khôi phục theo đồng thuận nguồn với Duel và T50 đã khóa."""
import argparse
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_exchange as parent
from packages.identity import gap_consensus as model
from scripts.simulation.market_ai_release import sha,require

audit,run=parent.audit,parent.run
PIN="7f4ce6dab502b5e50cedde94b9538beb0fa1e2167d7cdb7a525f26dadfe15ea2"


def spec():
    return dict(driver=sha(Path(__file__)),model=sha(Path(model.__file__)),modes=list(model.MODES),
                parent=PIN,config=parent.spec(),release=False)


def predict(root,out):
    settings=spec()
    source=audit.read(root/"C04"/"seal.json",PIN)
    require(source["config"]==settings["config"],"Khác nguồn")
    out.mkdir(exist_ok=False)
    timing,index={},{}
    with patch.object(parent.trace.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")), \
            patch.object(audit.metric.audit,"references",side_effect=RuntimeError("Cấm nhãn")):
        for key,r in source["index"].items():
            for arm,reference in r.items():
                folder=out/key/arm
                folder.mkdir(parents=True)
                digest=reference["off"]["sha"]
                rows=audit.read(root/"C04"/key/arm/"off.json",digest)
                results=index.setdefault(key,{})[arm]={}
                elapsed=timing.setdefault(key,{})[arm]={}
                for mode in model.MODES:
                    start=perf_counter()
                    trial,events=model.recover(rows,run.CFG["fps"],mode)
                    elapsed[mode]=perf_counter()-start
                    for old,new in zip(rows,trial,strict=True):
                        run.model.check_frame(new)
                        require(all(dict(p,id=q["id"])==q for p,q in zip(old,new,strict=True)),"Đổi điểm")
                    stamp=run.publish(folder/(mode+".json"),trial)
                    if mode=="off":
                        require(stamp==digest,"Sai đối chứng")
                    results[mode]=dict(sha=stamp,events=events)
                    print(key,arm,mode,len(events),flush=True)
    require(settings==spec(),"Đổi cấu hình")
    run.publish(out/"timing.json",dict(times=timing,peakBytes=parent.base.peak_bytes()))
    print(run.publish(out/"seal.json",dict(config=settings,index=index)))


def score(root,out,pin):
    settings=spec()
    seal=audit.read(out/"seal.json",pin)
    source=audit.read(root/"C04"/"seal.json",PIN)
    require(seal["config"]==settings and tuple(seal["index"])==parent.trace.KEYS,"Sai mã")
    for key,r in source["index"].items():
        require(r.keys()==seal["index"][key].keys(),"Sai đối chứng")
        for arm,v in r.items():
            item=seal["index"][key][arm]
            require(item["off"]["sha"]==v["off"]["sha"],"Sai đối chứng")
            for mode in model.MODES:
                require(sha(out/key/arm/(mode+".json"))==item[mode]["sha"],"Sai dự đoán")
    results={}
    for key,r in seal["index"].items():
        inputs=audit.metric.cohort(key)
        for arm,modes in r.items():
            result=results.setdefault(key,{})[arm]={}
            cache={}
            for mode in model.MODES:
                stamp=modes[mode]["sha"]
                if stamp not in cache:
                    rows=audit.read(out/key/arm/(mode+".json"),stamp)
                    cache[stamp]=audit.metric.metric(rows,*inputs)
                trial=cache[stamp]
                if mode=="off":
                    control=trial
                result[mode]=dict(trial[0],vsControl=audit.metric.contrast(control,trial))
                m=trial[0]["metrics"]
                print(key,arm,mode,m["switches"],m["idtp"],m["other"],m["missing"],flush=True)
    require(spec()==settings,"Đổi cấu hình")
    print(run.publish(out/"metrics.json",dict(seal=pin,results=results,release=False)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--score")
    args=p.parse_args()
    parent.trace.engine.torch.set_num_threads(1)
    if args.score:
        score(args.root,args.out,args.score)
    else:
        predict(args.root,args.out)
