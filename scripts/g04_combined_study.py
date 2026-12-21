"""T19 · Đối chứng các lớp xử lý hậu kỳ trên ID5 và Duel."""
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
from packages.identity import whole_interval as method, short_gap
from scripts import g04_crossing_study as driver

run=prior.run
VARIANTS=("id5","id5_gap","id5_flank","id5_strict","id5_gap_flank","id5_gap_strict")
MODES=("duel",)+VARIANTS


def policy():
    return dict(parent=prior.policy(),driver=sha(Path(__file__)),model=sha(Path(method.__file__)),
                anchors=sha(Path(method.anchors.__file__)),gap=sha(Path(short_gap.__file__)),
                driverPolicy=driver.policy("settle_history_recover"),source=driver.PARENT,
                modes=list(MODES),release=False,development=True,training=False,seed=None,
                input="real",reference="reconstructed",physicalSyncVerified=False,
                scorer=sha(ROOT/"scripts/g04_duel_preassociation_score.py"))


def replay(key,parent):
    local,_,_,meta=run.inputs(key)
    data=run.source.read(parent/"seal.json",driver.PARENT)["index"][key]
    require(meta==data["meta"],"Lệch dữ liệu")
    base={}
    for source,name in (("duel","duel"),("id5","settle_history_recover")):
        sig=driver.reference(parent,name)[key]
        base[source]=run.source.read(parent/key/(name+".json"),sig)
    normal=base["duel"]
    for old,new in zip(normal,base["id5"],strict=True):
        require(run.model.check_frame(old)==run.model.check_frame(new),"Mất nguồn từ ID5")
    rows,logs={},{}
    patched,changes=short_gap.refine(base["id5"],meta["fps"],mode="gap")
    for mode in MODES:
        fill="_gap" in mode
        group=mode.split("_")[-1]
        start=normal if mode=="duel" else patched if fill else base["id5"]
        branch=group if group in ("flank","strict") else "off"
        result,events=method.refine(start,meta["fps"],mode=branch)
        for left,right in zip(normal,result,strict=True):
            require(run.model.check_frame(left)==run.model.check_frame(right),"Thay tập nguồn")
        rows[mode]=result
        logs[mode]=dict(fusion=events,positions=[],cuts=[],recovery=[],shortGap=changes if fill else [],
                        inherited=mode!="duel")
    return meta,local,rows,logs


def predict(out,parent):
    pins=policy()
    require(list(prior.KEYS)==run.CFG["development"],"Sai tập")
    out.mkdir(exist_ok=False,parents=True)
    entries={}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        for key in prior.KEYS:
            folder=out/key
            folder.mkdir()
            meta,_,rows,logs=replay(key,parent)
            files={k:run.publish(folder/(k+".json"),r) for k,r in rows.items()}
            require(files["duel"]==run.parent_pin(key),"Đối chứng sai")
            entries[key]=dict(meta=meta,files=files,log=run.publish(folder/"events.json",logs))
            print(key,{k:len(v['fusion']) for k,v in logs.items()},flush=True)
    require(pins==policy(),"Mã thay đổi")
    return run.publish(out/"seal.json",dict(index=entries,policy=pins,
                       at=datetime.now(timezone.utc).isoformat()))


def verified(out,pin,parent):
    doc=run.source.read(out/"seal.json",pin)
    require(doc["policy"]==policy() and tuple(doc["index"])==prior.KEYS,"Sai cấu hình")
    for key,v in doc["index"].items():
        with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
            meta,local,rows,log=replay(key,parent)
            require(meta==v["meta"] and v["files"]["duel"]==run.parent_pin(key)
                    and tuple(v["files"])==MODES,"Sai phiên")
            for k,sig in v["files"].items():
                require(run.source.read(out/key/(k+".json"),sig)==rows[k],"Sai tái lập")
            require(run.source.read(out/key/"events.json",v["log"])==log,"Sai nhật ký")
        yield key,meta,local,rows,log


def score(out,pin,parent):
    from scripts import g04_duel_preassociation_score as evaluate
    pins=policy()
    results={}
    for k,meta,local,arms,logs in verified(out,pin,parent):
        # Bộ chấm dùng tên nội bộ duel cho đối chứng. Công bố rõ tên thật và nguồn.
        def relative(mapping):
            return {"duel":mapping["id5"],**{x:mapping[x] for x in VARIANTS if x!="id5"}}
        m=evaluate.evaluate(meta,local,relative(arms),relative(logs))
        m["id5"]=m.pop("duel")
        m["duel"]=evaluate.evaluate(meta,local,{"duel":arms["duel"]},logs)["duel"]
        truth,_=evaluate.s.audit.references(meta["session"])
        metric=evaluate.s.metrics
        audit=evaluate.s.audit
        def match(rows):
            return [audit.matches(r,v,t) for t,(r,v) in enumerate(zip(rows,truth,strict=True))]
        baseline=match(arms["duel"])
        original=metric.changes(arms["duel"],baseline)
        for name in VARIANTS:
            direct=match(arms[name])
            m[name]["vsDuel"]=metric.delta(original,metric.changes(arms[name],direct))
            m[name]["duelLineage"]=evaluate.s.trace(arms["duel"],arms[name],baseline,direct)[0]
            m[name]["conditional"]=evaluate.assignment.compare(arms["id5"],arms[name],truth,audit)
            m[name]["needsInheritedReview"]=True
        results[k]={n:m[n] for n in MODES}
    require(pins==policy(),"Mã chấm thay đổi")
    return run.publish(out/"metrics.json",dict(results=results,control="id5",seal=pin,status="BLOCKED"))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("predict","score"))
    p.add_argument("parent",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("pin",nargs="?")
    args=p.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.action=="predict":
        print(predict(args.out,args.parent))
    else:
        print(score(args.out,args.pin,args.parent))
