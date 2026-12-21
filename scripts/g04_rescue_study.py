"""G04 ngoại tuyến. Khôi phục nguồn từ hộp cục bộ và theo dõi một phiên."""
import argparse
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter
from unittest.mock import patch
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import observation_rescue as rescue
from scripts import g04_duel_preassociation as prior
from scripts.simulation.market_ai_release import sha, require

run = prior.run
MODES = ("duel","ids","regroup","project","joint")


def policy(clipped=False):
    return dict(clipped=clipped,parent=prior.policy(),driver=sha(Path(__file__)),modes=list(MODES),
                files={f:sha(ROOT/f) for f in ("packages/identity/observation_rescue.py",
                       "packages/identity/source_restart.py","scripts/g04_rescue_score.py",
                       "scripts/core30_train.py","scripts/yolo_tracker_follow.py")},
                input="real",floor="reconstructed",release=False,training=False,seed=None,
                syncVerified=False,scope="development",offline=True)


def trial(session, points, local, links, scope, *, clipped=False):
    session.check(points)
    require(type(scope) is type(session) and scope==session and
            (session.width,session.height)==(640,360), "Sai phạm vi, raster hoặc hiệu chuẩn")
    scope.check(points)
    hz = session.fps
    def replay(rows):
        return prior.prior.g04_main.replay(rows,hz,links,mode="duel")[0]
    duel = replay(points)
    events = rescue.propose(duel,local,hz,enabled=True,clipped=clipped)
    results = {"duel":duel,"ids":rescue.apply(duel,events,ids=True)}
    for name,position in (("regroup",False),("project",True)):
        inputs = rescue.apply(points,events,sources=True,position=position)
        results[name] = replay(inputs)
    results["joint"] = rescue.apply(duel,events,ids=True,sources=True,position=True)
    for name,rows in results.items():
        for old,new in zip(duel,rows,strict=True):
            require(len(old)==len(new) and run.model.check_frame(old)<=run.model.check_frame(new),
                    "Mất nguồn hoặc thay số nhóm")
            for p,q in zip(old,new):
                keep = dict(q,id=p["id"])
                if name in ("project","joint"):
                    keep.update(x=p["x"],y=p["y"])
                if name in ("regroup","project","joint"):
                    keep.update(sources=p["sources"])
                require(keep==p,"Thay đổi ngoài phạm vi")
    return results, events


def predict(out,clipped=False):
    pins = policy(clipped)
    start = datetime.now(timezone.utc).isoformat()
    require(list(prior.KEYS)==run.CFG["development"],"Chỉ tập phát triển")
    out.mkdir(parents=True, exist_ok=False)
    index = {}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        _,links = run.source.baseline.gt.tr.load("combined")
        for key in prior.KEYS:
            local,rig,points,meta = run.inputs(key)
            if key in ("retail0-a","retail0-c"):
                points = run.paired([r for _,r in run.source.proposals(local,rig,meta["start"])],points)
            session = prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                          "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
            t0 = perf_counter()
            arms,events = trial(session,points,local,links,session,clipped=clipped)
            duration = perf_counter()-t0
            folder = out/key
            folder.mkdir()
            files = {k:run.publish(folder/(k+".json"),v) for k,v in arms.items()}
            require(files["duel"]==run.parent_pin(key),"Sai mốc Duel")
            log = run.publish(folder/"events.json",events)
            index[key]=dict(scope=asdict(session),meta=meta,files=files,log=log,seconds=duration)
            print(key,len(events),round(duration,3),flush=True)
    require(pins==policy(clipped),"Mã thay đổi")
    return run.publish(out/"seal.json",dict(policy=pins,index=index,start=start,
                       stop=datetime.now(timezone.utc).isoformat()))


def read(out,digest,clipped=False):
    seal = run.source.read(out/"seal.json",digest)
    require(seal["policy"]==policy(clipped) and tuple(seal["index"])==prior.KEYS,"Sai giao thức")
    for key,entry in seal["index"].items():
        local,_,_,meta = run.inputs(key)
        session = prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                      "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
        require(entry["meta"]==meta and entry["scope"]==asdict(session) and
                entry["files"]["duel"]==run.parent_pin(key) and tuple(entry["files"])==MODES,"Sai phiên")
        logs = run.source.read(out/key/"events.json",entry["log"])
        arms = {k:run.source.read(out/key/(k+".json"),v) for k,v in entry["files"].items()}
        for rows in arms.values():
            session.check(rows)
        yield key,meta,local,arms,logs


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("predict","score"))
    p.add_argument("out",type=Path)
    p.add_argument("digest",nargs="?")
    p.add_argument("--clipped",action="store_true")
    args = p.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.action=="predict":
        print(predict(args.out,args.clipped))
    else:
        from scripts.g04_rescue_score import evaluate
        pins = policy(args.clipped)
        results = {k:evaluate(meta,local,arms,log) for k,meta,local,arms,log in read(args.out,args.digest,args.clipped)}
        require(pins==policy(args.clipped),"Thay đổi mã")
        print(run.publish(args.out/"metrics.json",dict(results=results,seal=args.digest,
                          status="BLOCKED",release=False)))
