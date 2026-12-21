"""T16 · Hiệu chỉnh đa góc độc lập với gán mã và trước Duel."""
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
import argparse
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_duel_preassociation as prior
from scripts.simulation.market_ai_release import sha,require
from packages.identity import envelope_fusion as fusion

run=prior.run
VARIANTS=("full","partial","agree")
MODES=("duel",)+tuple(m+"_"+s for m in VARIANTS for s in ("xy","duel"))


def policy():
    return dict(parent=prior.policy(),driver=sha(Path(__file__)),model=sha(Path(fusion.__file__)),
                envelope=sha(Path(fusion.model.__file__)),
                modes=list(MODES),release=False,development=True,training=False,seed=None,
                input="real",reference="reconstructed",physicalSyncVerified=False,
                scorer=sha(ROOT/"scripts/g04_rescue_score.py"))


def replay(key,links):
    local,rig,frames,meta=run.inputs(key)
    if key in ("retail0-a","retail0-c"):
        frames=run.paired([r for _,r in run.source.proposals(local,rig,meta["start"])],frames)
    session=prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
    session.check(frames)
    hz=session.fps
    duel,_=prior.associate(frames,hz,links,[])
    samples=fusion.scan(frames,local,rig,(session.width,session.height))
    extent=next(iter(rig.values())).extent
    require(all(tuple(c.extent)==tuple(extent) for c in rig.values()),"Sai hệ tọa độ")
    rows,logs={"duel":duel},{}
    for mode in VARIANTS:
        revised,events=fusion.refine(frames,samples,extent,mode=mode)
        after=[[dict(p,id=q["id"]) for p,q in zip(r,s,strict=True)]
               for r,s in zip(revised,duel,strict=True)]
        before,_=prior.associate(revised,hz,links,[])
        for r,s in zip(frames,before,strict=True):
            require([p["sources"] for p in r]==[p["sources"] for p in s],"Thay nguồn")
        rows[mode+"_xy"]=after
        rows[mode+"_duel"]=before
        logs[mode]=events
    return meta,local,rows,logs


def predict(out):
    pins=policy()
    require(list(prior.KEYS)==run.CFG["development"],"Sai tập")
    out.mkdir(exist_ok=False,parents=True)
    entries={}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        _,links=run.source.baseline.gt.tr.load("combined")
        for key in prior.KEYS:
            folder=out/key
            folder.mkdir()
            meta,_,rows,logs=replay(key,links)
            files={k:run.publish(folder/(k+".json"),r) for k,r in rows.items()}
            require(files["duel"]==run.parent_pin(key),"Đối chứng sai")
            entries[key]=dict(meta=meta,files=files,log=run.publish(folder/"events.json",logs))
            print(key,{k:len(v) for k,v in logs.items()},flush=True)
    require(pins==policy(),"Mã thay đổi")
    return run.publish(out/"seal.json",dict(index=entries,policy=pins,
                       at=datetime.now(timezone.utc).isoformat()))


def verified(out,pin):
    doc=run.source.read(out/"seal.json",pin)
    require(doc["policy"]==policy() and tuple(doc["index"])==prior.KEYS,"Sai cấu hình")
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        _,links=run.source.baseline.gt.tr.load("combined")
    for key,v in doc["index"].items():
        with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
            meta,local,rows,log=replay(key,links)
            require(meta==v["meta"] and v["files"]["duel"]==run.parent_pin(key)
                    and tuple(v["files"])==MODES,"Sai phiên")
            for k,sig in v["files"].items():
                require(run.source.read(out/key/(k+".json"),sig)==rows[k],"Sai tái lập")
            require(run.source.read(out/key/"events.json",v["log"])==log,"Sai nhật ký")
        yield key,meta,local,rows,log


def score(out,pin):
    from scripts import g04_rescue_score as evaluate
    pins=policy()
    results={}
    for k,meta,local,arms,logs in verified(out,pin):
        m=evaluate.evaluate(meta,local,arms,logs)
        for name in VARIANTS:
            require(m[name+"_xy"]["fixed"]["switches"]==m["duel"]["switches"],"Đối chứng XY")
        results[k]=m
    require(pins==policy(),"Mã chấm thay đổi")
    return run.publish(out/"metrics.json",dict(results=results,seal=pin,status="BLOCKED"))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("predict","score"))
    p.add_argument("out",type=Path)
    p.add_argument("pin",nargs="?")
    args=p.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.action=="predict":
        print(predict(args.out))
    else:
        print(score(args.out,args.pin))
