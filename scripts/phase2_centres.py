"""C03 · Tách thay đổi tâm và nguồn, chỉ dùng chẩn đoán."""
import argparse
from math import dist
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_partition as c2
from scripts.simulation.market_ai_release import require,sha

PIN="3e14eb6d18207718fbc820e1a9d1a0996bbcd0fc9d783963aa67829a7d9c2996"
MODES=("off","sources","position","joint","motion")
parent=c2.parent
trace,run,engine=c2.trace,c2.run,c2.engine


def point(p):
    return p["x"],p["y"]


def best(group,others):
    votes=[len(group & s) for s in others]
    n=max(votes)
    return votes.index(n) if n and votes.count(n)==1 else None


def keys(groups):
    return [set(map(tuple,g["sources"])) for g in groups if g["logit"]>=0]


def anchors(groups):
    return {tuple(z):point(g) for g in groups if g["logit"]>=0 for z in g["sources"]}


def resolve(original,trial,left,right,mode):
    old=[g for g in original if g["logit"]>=0]
    new=[g for g in trial if g["logit"]>=0]
    a,b=keys(old),keys(new)
    require(len(a)==len(b) and set().union(*a)==set().union(*b),"Thay nguồn")
    output=[]
    for i,s in enumerate(a):
        j=best(s,b)
        if j is None or best(b[j],a)!=i:
            return None
        p,q=old[i],new[j]
        if mode=="motion" and s!=b[j]:
            common=s&b[j]&left.keys()&right.keys()
            if not common:
                return None
            for z in common:
                mid=[(u+v)/2 for u,v in zip(left[z],right[z],strict=True)]
                if dist(point(q),mid)>dist(point(p),mid):
                    return None
        position=p if mode=="sources" else q
        source=p if mode=="position" else q
        output.append(dict(position,sources=source["sources"]))
    return output


def config():
    return dict(driver=sha(Path(__file__)),parent=PIN,prior=c2.config(),modes=list(MODES),release=False)


def predict(root,out):
    spec=config()
    second=c2.read(root/"C02"/"seal.json",PIN)
    first=c2.read(root/"C01b"/"seal.json",c2.PIN)
    require(second["config"]==spec["prior"] and first["config"]==spec["prior"]["prior"],"Lệch cấu hình")
    source=parent.audit.checked(root/"A01")
    out.mkdir(exist_ok=False)
    index,timing={},{}
    with patch.object(engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")), \
            patch.object(parent.audit.metric.audit,"references",side_effect=RuntimeError("Cấm nhãn")):
        _,links=trace.source.baseline.gt.tr.load("combined")
        for key,entry in source["index"].items():
            folder=out/key
            folder.mkdir()
            data=list(trace.stream(root/"A01",key,entry))
            pin=first["index"][key]["events"]["bilateral"]
            raw=c2.read(root/"C01b"/key/"bilateral-events.json",pin)["edits"]
            times=c2.read(root/"C02"/key/"confirmed-events.json",
                          second["index"][key]["events"]["confirmed"])["edits"]
            raw={r["t"]:r["revised"] for r in raw}
            files,events,timing[key]={},{},{}
            for mode in MODES:
                start=perf_counter()
                edits={}
                if mode!="off":
                    for t in times:
                        require(0<t<len(data)-1,"Thiếu ngữ cảnh")
                        revised=resolve(data[t]["groups"],raw[t],anchors(data[t-1]["groups"]),
                                        anchors(data[t+1]["groups"]),mode)
                        if revised is not None:
                            edits[t]=revised
                # Cặp đã được kiểm ở trên, dùng cùng cơ chế phát lại với C02.
                rows,log=c2.replay(key,data,edits,"tokens",entry["meta"],[],links)
                require(log["edits"]==sorted(edits),"Sai mốc")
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


def score(root,out,pin):
    spec=config()
    seal=c2.read(out/"seal.json",pin)
    require(seal["config"]==spec and tuple(seal["index"])==trace.KEYS,"Sai khóa")
    source=parent.audit.checked(root/"A01")
    for key,entry in seal["index"].items():
        require(entry["files"]["off"]==source["index"][key]["duel"],"Sai đối chứng")
        for m in MODES:
            for ext,kind in ((".json","files"),("-events.json","events")):
                require(sha(out/key/(m+ext))==entry[kind][m],"Sai dấu băm")
    results={}
    metric=parent.audit.metric
    for key,entry in seal["index"].items():
        results[key]={}
        inputs=metric.cohort(key)
        for m in MODES:
            rows=c2.read(out/key/(m+".json"),entry["files"][m])
            trial=metric.metric(rows,*inputs)
            if m=="off":
                control=trial
            results[key][m]=dict(trial[0],vsDuel=metric.contrast(control,trial))
            print(key,m,trial[0]["metrics"]["switches"],flush=True)
    require(spec==config(),"Sai mã")
    print(run.publish(out/"metrics.json",dict(seal=pin,results=results,release=False)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--score")
    args=p.parse_args()
    engine.torch.set_num_threads(1)
    if args.score:
        score(args.root,args.out,args.score)
    else:
        predict(args.root,args.out)
