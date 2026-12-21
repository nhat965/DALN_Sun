"""T18 · Ràng buộc đầu và cuối đoạn nhóm thừa."""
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
from packages.identity import whole_interval as method

run=prior.run
VARIANTS=("flank","clear","strict")
MODES=("duel",)+VARIANTS


def policy():
    return dict(parent=prior.policy(),driver=sha(Path(__file__)),model=sha(Path(method.__file__)),
                anchors=sha(Path(method.anchors.__file__)),
                modes=list(MODES),release=False,development=True,training=False,seed=None,
                input="real",reference="reconstructed",physicalSyncVerified=False,
                scorer=sha(ROOT/"scripts/g04_duel_preassociation_score.py"))


def replay(key,links):
    local,rig,frames,meta=run.inputs(key)
    if key in ("retail0-a","retail0-c"):
        frames=run.paired([r for _,r in run.source.proposals(local,rig,meta["start"])],frames)
    session=prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
    session.check(frames)
    hz=session.fps
    duel,_=prior.associate(frames,hz,links,[])
    rows,logs={"duel":duel},{}
    for mode in MODES:
        revised,events=method.refine(duel,hz,mode="off" if mode=="duel" else mode)
        rows[mode]=revised
        logs[mode]=dict(fusion=events,positions=[],cuts=[],recovery=[])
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
            print(key,{k:len(v['fusion']) for k,v in logs.items()},flush=True)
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
    from scripts import g04_duel_preassociation_score as evaluate
    pins=policy()
    results={}
    for k,meta,local,arms,logs in verified(out,pin):
        m=evaluate.evaluate(meta,local,arms,logs)
        truth,_=evaluate.s.audit.references(meta["session"])
        for name in VARIANTS:
            m[name]["conditional"]=evaluate.assignment.compare(arms["duel"],arms[name],truth,evaluate.s.audit)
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
