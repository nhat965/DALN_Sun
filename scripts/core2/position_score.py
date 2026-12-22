"""D15. Kiểm từng hệ số K16R và đo sai số trên cùng nguồn đã ghi ở O09."""
import argparse
from collections import Counter,defaultdict
from math import dist,isclose
from pathlib import Path

from . import evidence,score,segment_replay as replay,ray_oracle as oracle,runtime,fit_proof
from packages.core2 import segment,linked_projection,projection

ORACLE = "3d027b0220ecf92ba53003dc962b6aed17261a448a7f7f7e0fc6b4e688d67fc1"


def verify(log,frame,entries,values,expected,t,mode):
    if log[0]!=t or len(log)!=2:
        raise ValueError("Sai khung trong nhật ký")
    order = {}
    for key,w,xy in log[1]:
        if key in order or isinstance(w,bool) or not 0.<=w<=1.:
            raise ValueError("Khóa lặp hoặc hệ số ngoài đoạn")
        order[key] = w,tuple(xy)
    result = []
    for o,q in zip(frame,entries,strict=True):
        if mode=="control" or q.reason!=projection.SWAP:
            result.append(q.adjusted)
            continue
        stamp = linked_projection.origin(o)
        if stamp not in order:
            raise ValueError("Thiếu tọa độ")
        w,p = order.pop(stamp)
        if mode=="midpoint":
            target = .5
        else:
            params = expected[mode]
            dims = len(segment.SETS[mode])
            target = params.predict(values[o.sample.token][:dims])
        if w!=target or any(not isclose(a*(1-w)+b*w,x,rel_tol=1e-12,abs_tol=1e-12)
                             for a,b,x in zip(q.adjusted,q.visible,p,strict=True)):
            raise ValueError("Hệ số hoặc điểm đã lưu không đúng")
        result.append(p)
    if order:
        raise ValueError("Dư nguồn can thiệp")
    return result


def better(base,test):
    for k in base:
        if base[k]["n"]!=test[k]["n"]:
            raise ValueError("Sai tập đo")
    a,b = base["eligible"],test["eligible"]
    gains = sum(test[k]["mean"]<base[k]["mean"] for k in base if k.startswith("eligible/P"))
    return dict(gains=gains,mean=b["mean"]<=.9*a["mean"],tail=b["p95"]<=a["p95"],
                diverse=gains>=4,inside=test["all"]["inside"]>=base["all"]["inside"])


def session(a01,root,out,key,entry,source,proof,parent):
    index,linked = source
    train = replay.io.edge_model.fold(key)
    if entry["fit"]!=replay.FIT[train] or entry["linked"]!=linked["index"][key]["linked"]:
        raise ValueError("Khác tập nguồn")
    models = replay.load(root,key,index)
    modes = segment.MODES
    if set(entry["files"])!={m+"_"+k for m in modes for k in ("live","offline")}:
        raise ValueError("Thiếu nhánh")
    records = []
    for mode in modes:
        path = out/key/(mode+"_live-position.jsonl.gz")
        records.append(evidence.records(evidence.frozen(path,entry["files"][mode+"_live"]["position"])))
    spec = index[key]
    _,pins,cal = replay.legacy.engine.m.read_source()
    scope,cams = replay.source.profile(key,spec,cal,pins["calibration"].sha256)
    inputs = replay.io.stream(a01,root,key,scope,cams,index,linked)
    meta,truth,_,tags = score.metric.cohort(key)
    if meta!=entry["meta"]:
        raise ValueError("Phiên khác")
    ids = sorted({p["id"] for row in truth for p in row})
    who = {g:f"P{i+1:02d}" for i,g in enumerate(ids)}
    errors,stats = defaultdict(lambda:defaultdict(list)),defaultdict(Counter)
    extractor = segment.Extract(scope,cams,replay.io.config()["radius"])
    for t,((obs,choices),refs,votes,*logs) in enumerate(zip(inputs,truth,tags,*records,strict=True),scope.first_frame):
        estimates = extractor.step(t,obs,choices,"history")
        points = {}
        for mode,log in zip(modes,logs,strict=True):
            points[mode] = verify(log,obs,choices,estimates,models,t,mode)
            for _,w,_ in log[1]:
                stats[mode]["start" if w==0 else "end" if w==1 else "interior"] += 1
        target = {p["id"]:(p["x"],p["y"]) for p in refs}
        for i,(o,q) in enumerate(zip(obs,choices,strict=True)):
            z = o.sample.token
            if z not in votes or q.adjusted is None:
                continue
            fields = ["all","C"+str(z[0]),who[votes[z]]]
            if q.reason==projection.SWAP:
                fields.extend(["eligible","eligible/C"+str(z[0]),"eligible/"+who[votes[z]]])
            for mode in modes:
                delta = dist(points[mode][i],target[votes[z]])
                for name in fields:
                    errors[mode][name].append(delta)
    summaries = {n:{k:oracle.summarize(v) for k,v in errors[n].items()} for n in modes}
    for mode,ref in (("control","adjusted"),("midpoint","midpoint")):
        for k,v in summaries[mode].items():
            if v!=parent[k][ref]:
                raise ValueError("Không trùng O09 "+mode+" "+k)
    for n in modes:
        if stats[n].total()!=(0 if n=="control" else linked["index"][key]["flags"][projection.SWAP]):
            raise ValueError("Thiếu hệ số điều chỉnh")
    if proof["config"]["interpolation"]!=replay.io.config():
        raise ValueError("Sai công thức điểm")
    return {m:dict(summary=v,weights=stats[m],test=better(summaries["control"],v)) for m,v in summaries.items()}


def run(a01,root,out,trial,pin):
    if not trial.isalnum():
        raise ValueError("Tên lần chạy")
    folder = root/trial
    initial = score.validate(a01,folder,pin,"core2")[0]
    spec = score.settings()
    data = runtime.verify(root/"O09-report.json",ORACLE)
    if (initial["config"]!=replay.settings(segment.MODES) or data["prior"]!=replay.io.P02 or
            data["score"]!=spec or data["driver"]!=runtime.pin(Path(oracle.__file__)) or not data["oracle"]):
        raise ValueError("Sai phép đo")
    inputs = replay.io.read(a01,root)
    costs = fit_proof.check(root,inputs[0])
    results = {}
    for k,item in initial["index"].items():
        members = session(a01,root,folder,k,item,inputs,initial,data["results"][k])
        for n,v in members.items():
            s = v["summary"]["eligible"]
            print(k,n,round(s["mean"],6),round(s["p95"],6),v["test"],flush=True)
        results[k] = members
    if (fit_proof.check(root,inputs[0])!=costs or spec!=score.settings()
            or initial!=score.validate(a01,folder,pin,"core2")[0]
            or replay.io.read(a01,root)!=inputs):
        raise ValueError("Thay đầu vào")
    print(runtime.write(out,dict(release=False,trial=pin,reference=ORACLE,driver=runtime.pin(Path(__file__)),
                                 score=spec,results=results,fit=costs,
                                 guard=runtime.pin(Path(fit_proof.__file__)))))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    p.add_argument("trial")
    p.add_argument("pin")
    run(**vars(p.parse_args()))
