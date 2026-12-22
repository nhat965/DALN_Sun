"""C02 · Thử độc lập mức bảo toàn nhóm và nguồn camera sau lọc."""
import argparse
from itertools import combinations
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_regroup as parent
from scripts.simulation.market_ai_release import require,sha

PIN="c044628c34f64de8b518df7983511afe77116e79732f9c5c37535a0775976b62"
MODES=("off","count","tokens","confirmed")
trace=parent.trace
run=trace.run
engine=trace.engine
read=parent.audit.read


def pairs(groups):
    return {frozenset((a,b)) for group in groups for a,b in combinations(group,2)}


def allow(old,new,left,right,mode):
    if mode=="off" or len(old)!=len(new):
        return False
    if mode=="count":
        return True
    if {z for g in old for z in g}!={z for g in new for z in g}:
        return False
    if mode=="tokens":
        return True
    if mode!="confirmed":
        raise ValueError("Sai cấu hình")
    for a,b in pairs(new)-pairs(old):
        if not all(any(a in table and b in table[a] for table in side) for side in (left,right)):
            return False
    return True


def retained(groups):
    return [dict(x=g["x"],y=g["y"],sources=g["sources"]) for g in groups if g["logit"]>=0]


def replay(key,data,edits,mode,meta,history,links):
    hz=meta["fps"]
    frames=[]
    times=[]
    tokens=parent.model.sources
    for t,e in enumerate(data):
        row=retained(e["groups"])
        if t in edits:
            trial=retained(edits[t])
            if allow(tokens(row),tokens(trial),history[max(0,t-hz):t],history[t+1:t+1+hz],mode):
                row=trial
                times.append(t)
        frames.append(row)
    groups=[[(engine.n.np.asarray([p["x"],p["y"]]),tuple(map(tuple,p["sources"])))
             for p in row] for row in frames]
    require(meta["variant"]==key and hz==parent.camera.FPS,"Sai phiên")
    with patch.object(engine.e,"START",meta["start"]):
        paired=run.paired(frames,parent.camera.temporal(groups))
    result,events=run.model.g04_main.replay(paired,hz,links,mode="duel")
    for row in result:
        run.model.check_frame(row)
    return result,dict(edits=times,duels=events)


def config():
    return dict(driver=sha(Path(__file__)),parent=PIN,prior=parent.config(parent.model.MODES),
                modes=list(MODES),release=False)


def predict(root,out):
    spec=config()
    source=read(root/"C01b"/"seal.json",PIN)
    require(source["config"]==spec["prior"],"Lệch cấu hình C01")
    a01=parent.audit.checked(root/"A01")
    out.mkdir(exist_ok=False)
    index,timing={},{}
    with patch.object(engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")), \
            patch.object(parent.audit.metric.audit,"references",side_effect=RuntimeError("Cấm nhãn")):
        _,links=trace.source.baseline.gt.tr.load("combined")
        for key,entry in a01["index"].items():
            folder=out/key
            folder.mkdir()
            data=list(trace.stream(root/"A01",key,entry))
            history=parent.model.index([parent.model.sources(e["groups"]) for e in data])
            pin=source["index"][key]["events"]["bilateral"]
            raw=read(root/"C01b"/key/"bilateral-events.json",pin)["edits"]
            edits={r["t"]:r["revised"] for r in raw}
            files,events,timing[key]={},{},{}
            for mode in MODES:
                start=perf_counter()
                rows,log=replay(key,data,edits,mode,entry["meta"],history,links)
                timing[key][mode]=perf_counter()-start
                files[mode]=run.publish(folder/(mode+".json"),rows)
                events[mode]=run.publish(folder/(mode+"-events.json"),log)
                if mode=="off":
                    require(files[mode]==entry["duel"],"Đối chứng lệch")
                print(key,mode,len(log["edits"]),flush=True)
            index[key]=dict(files=files,events=events)
    require(spec==config(),"Sai mã")
    run.publish(out/"timing.json",dict(times=timing,peakBytes=parent.peak_bytes()))
    print(run.publish(out/"seal.json",dict(config=spec,index=index)))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--score")
    args=p.parse_args()
    engine.torch.set_num_threads(1)
    if args.score:
        parent.score(args.root,args.out,args.score,MODES,config(),lambda _:config())
    else:
        predict(args.root,args.out)


if __name__=="__main__":
    main()
