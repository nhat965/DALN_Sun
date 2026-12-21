"""T09 · Nhóm lại hai phía. Giữ mọi nguồn, kiểm trước và sau khi cập nhật Duel."""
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
from packages.identity import parallel_anchors as anchors

run=prior.run
MODES=("duel","after","before")


def policy():
    return dict(parent=prior.policy(),driver=sha(Path(__file__)),model=sha(Path(anchors.__file__)),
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
    after,events=anchors.partition(duel,hz,enabled=True)
    grouped,check=anchors.partition(frames,hz,enabled=True)
    require(check==events,"Phụ thuộc ID")
    before,_=prior.associate(grouped,hz,links,[])
    rows=dict(duel=duel,after=after,before=before)
    logs={k:dict(fusion=[] if k=="duel" else events,positions=[],cuts=[],recovery=[]) for k in rows}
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
            print(key,len(logs["after"]["fusion"]),flush=True)
    require(pins==policy(),"Mã thay đổi")
    return run.publish(out/"seal.json",dict(index=entries,policy=pins,
                       at=datetime.now(timezone.utc).isoformat()))


def verified(out,pin):
    doc=run.source.read(out/"seal.json",pin)
    require(doc["policy"]==policy() and tuple(doc["index"])==prior.KEYS,"Sai cấu hình")
    for key,v in doc["index"].items():
        local,_,_,meta=run.inputs(key)
        require(meta==v["meta"] and v["files"]["duel"]==run.parent_pin(key)
                and tuple(v["files"])==MODES,"Sai phiên")
        rows={k:run.source.read(out/key/(k+".json"),sig) for k,sig in v["files"].items()}
        log=run.source.read(out/key/"events.json",v["log"])
        require((rows["after"],log["after"]["fusion"])==
                anchors.partition(rows["duel"],meta["fps"],enabled=True),"Sai tái lập")
        yield key,meta,local,rows,log


def score(out,pin):
    from scripts import g04_duel_preassociation_score as evaluate
    pins=policy()
    results={}
    for k,meta,local,arms,logs in verified(out,pin):
        m=evaluate.evaluate(meta,local,arms,logs)
        truth,_=evaluate.s.audit.references(meta["session"])
        for name in MODES[1:]:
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
