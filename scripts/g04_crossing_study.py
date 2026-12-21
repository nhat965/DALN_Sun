"""Đánh giá ngoại tuyến các quy tắc sửa nhóm hoặc ID trên tập phát triển."""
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
from packages.identity import crossing_swap, short_gap
MODES=("duel","swap","exclusive","majority","gap","strict")
PARENT="d8f2879ab750e13e4df05ac54b880c7a279286aaf65ee5bd5d18b8210d661d9b"
PARENTS=("duel","settle_history_recover")

run=prior.run


def policy(base):
    files=["packages/identity/crossing_swap.py","packages/identity/short_gap.py","scripts/g04_rescue_score.py",
           "scripts/core30_train.py","scripts/yolo_tracker_follow.py"]
    return dict(base=base,parent=prior.policy(),driver=sha(Path(__file__)),
                code={f:sha(ROOT/f) for f in files},release=False,training=False,
                sessionOnly=True,development=True,input="real",reference="reconstructed",
                physicalSyncVerified=False,seed=None,methods=list(MODES))


def reference(parent,base):
    doc=run.source.read(parent/"seal.json",PARENT)
    require(doc["policy"]==prior.policy() and base in PARENTS and tuple(doc["index"])==prior.KEYS,
            "Sai phiên bản")
    return {k:data["files"][base] for k,data in doc["index"].items()}


def predict(parent,out,base):
    pins=policy(base)
    refs=reference(parent,base)
    require(list(prior.KEYS)==run.CFG["development"],"Sai tập")
    out.mkdir(exist_ok=False,parents=True)
    entries={}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        for key in prior.KEYS:
            folder=out/key
            folder.mkdir()
            duel=run.source.read(parent/key/(base+".json"),refs[key])
            _,_,_,meta=run.inputs(key)
            session=prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                        "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
            session.check(duel)
            require(crossing_swap.refine(duel,session.fps)==(duel,[]),"Sai đối chứng")
            files,events={},{}
            for name in MODES[1:]:
                rows,events[name]=refine(duel,session.fps,name)
                for a,b in zip(duel,rows,strict=True):
                    run.model.check_frame(b)
                    require(all(dict(p,id=q["id"])==q for p,q in zip(a,b,strict=True)),"Mất nguồn")
                files[name]=run.publish(folder/(name+".json"),rows)
            entries[key]=dict(meta=meta,duel=refs[key],files=files,
                              log=run.publish(folder/"events.json",events))
            print(key,{k:len(v) for k,v in events.items()},flush=True)
    require(pins==policy(base),"Mã thay đổi")
    return run.publish(out/"seal.json",dict(index=entries,policy=pins,
                       at=datetime.now(timezone.utc).isoformat()))


def refine(duel,hz,mode):
    if mode=="swap":
        return crossing_swap.refine(duel,hz,enabled=True)
    return short_gap.refine(duel,hz,mode=mode)


def verified(parent,out,pin,base):
    refs=reference(parent,base)
    doc=run.source.read(out/"seal.json",pin)
    require(doc["policy"]==policy(base) and tuple(doc["index"])==prior.KEYS,"Sai cấu hình")
    for key,v in doc["index"].items():
        local,_,_,meta=run.inputs(key)
        require(meta==v["meta"] and v["duel"]==refs[key],"Sai phiên")
        duel=run.source.read(parent/key/(base+".json"),v["duel"])
        arms={"duel":duel}
        log=run.source.read(out/key/"events.json",v["log"])
        for name in MODES[1:]:
            arms[name]=run.source.read(out/key/(name+".json"),v["files"][name])
            replay,changes=refine(duel,meta["fps"],name)
            require(arms[name]==replay and log[name]==changes,"Sai kết quả")
        yield key,meta,local,arms,log


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("predict","score"))
    p.add_argument("parent",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("pin",nargs="?")
    p.add_argument("--base",choices=PARENTS,default="duel")
    args=p.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.action=="predict":
        print(predict(args.parent,args.out,args.base))
    else:
        from scripts.g04_rescue_score import evaluate
        pins=policy(args.base)
        results={k:evaluate(meta,local,rows,logs) for k,meta,local,rows,logs in
                 verified(args.parent,args.out,args.pin,args.base)}
        if args.base!="duel":
            for scores in results.values():
                scores[args.base]=scores.pop("duel")
        require(pins==policy(args.base),"Mã chấm thay đổi")
        print(run.publish(args.out/"metrics.json",dict(results=results,seal=args.pin,control=args.base,status="BLOCKED")))
