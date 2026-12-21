"""S03 · Độ nhạy của các bước sau ID5. Không xử lý ảnh hoặc thay nhãn."""
import argparse
from datetime import datetime,timezone
from hashlib import sha256
import json
from pathlib import Path
import sys
from unittest.mock import patch
import zlib

ROOT=Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]

import numpy as np

from scripts import g04_combined_study as study
from scripts.simulation.market_ai_release import sha,require

MODES=("id5","id5_gap","id5_gap_flank","id5_gap_strict")


def config():
    return dict(driver=sha(Path(__file__)),version=np.__version__,upstream=study.policy(),
                modes=list(MODES),release=False,input="synthetic",reference="reconstructed",
                sampler="PCG64",training=False)


def displace(frames,key,kind,mm,seed):
    if kind=="control":
        require(mm==seed==0,"Sai đối chứng")
        return frames
    require(kind in ("camera","point") and mm in (25,50,100)
            and type(seed) is int and 0<=seed<16,"Sai cấu hình nhiễu")
    salt=int.from_bytes(sha256((kind+"/"+key).encode()).digest()[:8],"little")
    rng=np.random.Generator(np.random.PCG64([seed,salt]))
    cams=sorted({c for row in frames for p in row for c,_ in p["sources"]})
    size=len(cams) if kind=="camera" else sum(map(len,frames))
    values=rng.random((size,2))
    radii=mm/1000*np.sqrt(values[:,0])
    angles=2*np.pi*values[:,1]
    delta=np.column_stack((radii*np.cos(angles),radii*np.sin(angles)))
    shifts=dict(zip(cams,delta,strict=True)) if kind=="camera" else None
    cursor=iter(delta)
    out=[]
    for row in frames:
        result=[]
        for p in row:
            dx,dy=(next(cursor) if shifts is None else
                   np.mean([shifts[c] for c,_ in sorted(p["sources"])],axis=0))
            result.append(dict(p,x=float(p["x"]+dx),y=float(p["y"]+dy)))
        out.append(result)
    return out


def build(frames,hz):
    filled,changes=study.short_gap.refine(frames,hz,mode="gap")
    arms,logs={},{}
    for name in MODES:
        start=frames if name=="id5" else filled
        style=name.split("_")[-1]
        branch=style if style in ("flank","strict") else "off"
        rows,events=study.method.refine(start,hz,mode=branch)
        for a,b in zip(frames,rows,strict=True):
            require(study.run.model.check_frame(a)==study.run.model.check_frame(b),"Thay nguồn")
        arms[name]=rows
        logs[name]=dict(fusion=events,positions=[],cuts=[],recovery=[],
                        shortGap=changes if name!="id5" else [])
    return arms,logs


def payload(arms,logs):
    packed=json.dumps(dict(arms=arms,logs=logs),separators=(",",":"),allow_nan=False)
    return zlib.compress(packed.encode(),level=3)


def checked(args,pins):
    run=study.run
    doc=run.source.read(args.parent/"seal.json",args.pin)
    require(doc["policy"]==pins["upstream"] and tuple(doc["index"])==study.prior.KEYS,
            "Sai phiên bản T20")
    return doc["index"]


def predict(args):
    pins=config()
    index=checked(args,pins)
    start=datetime.now(timezone.utc).isoformat()
    args.out.mkdir(parents=True,exist_ok=False)
    results={}
    run=study.run
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        for key,info in index.items():
            _,_,_,meta=run.inputs(key)
            require(meta==info["meta"],"Sai mốc")
            frames=run.source.read(args.parent/key/"id5.json",info["files"]["id5"])
            noisy=displace(frames,key,args.kind,args.mm,args.seed)
            arms,logs=build(noisy,meta["fps"])
            if args.kind=="control":
                for name in MODES:
                    require(arms[name]==run.source.read(args.parent/key/(name+".json"),info["files"][name]),
                            "Không khớp T20")
            blob=payload(arms,logs)
            with (args.out/(key+".zlib")).open("xb") as f:
                f.write(blob)
            results[key]=sha256(blob).hexdigest()
            print(key,{name:len(log["fusion"]) for name,log in logs.items()},flush=True)
    require(pins==config(),"Mã dự đoán thay đổi")
    return run.publish(args.out/"seal.json",dict(parent=args.pin,policy=pins,files=results,
                       kind=args.kind,mm=args.mm,seed=args.seed,start=start))


def score(args):
    run=study.run
    pins=config()
    index=checked(args,pins)
    doc=run.source.read(args.out/"seal.json",args.digest)
    require(doc["parent"]==args.pin and doc["policy"]==pins and tuple(doc["files"])==tuple(index),
            "Niêm phong khác")
    for key,digest in doc["files"].items():
        require(sha(args.out/(key+".zlib"))==digest,"Dự đoán khác")
    from scripts import g04_duel_preassociation_score as scorer
    report={}
    control=None
    if doc["kind"]=="control":
        control=json.loads((args.parent/"metrics.json").read_bytes())
        require(control["seal"]==args.pin,"Sai mốc chấm")
    for key,info in index.items():
        blob=(args.out/(key+".zlib")).read_bytes()
        require(sha256(blob).hexdigest()==doc["files"][key],"Dự đoán thay đổi sau khóa")
        packet=json.loads(zlib.decompress(blob))
        local,_,_,meta=run.inputs(key)
        require(meta==info["meta"],"Sai phiên")
        def grouped(data):
            return {"duel" if n=="id5" else n:data[n] for n in MODES}
        values=scorer.evaluate(meta,local,grouped(packet["arms"]),grouped(packet["logs"]))
        values["id5"]=values.pop("duel")
        if control:
            for name,m in values.items():
                require(all(control["results"][key][name][k]==v for k,v in m.items()),"Sai chấm T20")
        report[key]=values
    require(config()==pins,"Mã chấm thay đổi")
    return run.publish(args.out/"metrics.json",dict(results=report,control="id5",seal=args.digest,
                       release=False,status="BLOCKED"))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("predict","score"))
    p.add_argument("parent",type=Path)
    p.add_argument("pin")
    p.add_argument("out",type=Path)
    p.add_argument("--kind",choices=("control","point","camera"),default="control")
    p.add_argument("--seed",type=int,default=0)
    p.add_argument("--mm",type=int,default=0)
    p.add_argument("--digest")
    args=p.parse_args()
    study.run.source.engine.torch.set_num_threads(1)
    print(predict(args) if args.action=="predict" else score(args))
