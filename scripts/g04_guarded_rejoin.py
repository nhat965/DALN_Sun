"""T26 · Đo tách biệt nội bộ ID2 trên ID5 gap. SMARTSTORE_ID5_ROOT chỉ thư mục ID5."""
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_split_study as lab, g04_interval_consensus as long
from scripts import g04_duel_rejoin as transfer, g04_duel_sparse as sparse
from scripts.g04_split_profile import feet_by_tick
from scripts.simulation.market_ai_release import require, sha
from packages.identity import independent_fusion as fusion, guarded_rejoin as guard

MODES=("strict","rays","strict_long","rays_long")


def pins():
    return dict(lab.pins(),wrapper=sha(Path(__file__)),long=long.pins(),
                guard=sha(Path(guard.__file__)),fusion=sha(Path(fusion.__file__)),
                rejoin=sha(Path(transfer.__file__)),sparse=sha(Path(sparse.__file__)),
                rayDriver=sha(ROOT/"scripts/g04_split_profile.py"),
                modes=[lab.CONTROL,*MODES])


def recover(base,local,hz):
    parent=Path(os.environ["SMARTSTORE_ID5_ROOT"])
    study=lab.source.study
    read=lab.run.source.read
    doc=read(parent/"seal.json",study.driver.PARENT)
    require(tuple(doc["index"])==lab.source.KEYS,"Sai tập")
    matched=[]
    for key,entry in doc["index"].items():
        if entry["meta"]["stop"]-entry["meta"]["start"]!=len(base):
            continue
        origin=read(parent/key/"settle_history_recover.json",entry["files"]["settle_history_recover"])
        if study.short_gap.refine(origin,hz,mode="gap")[0]!=base:
            continue
        source,_,_,meta=lab.run.inputs(key)
        require(source==local and meta==entry["meta"] and meta["fps"]==hz,"Khác đầu vào")
        duel=read(parent/key/"duel.json",entry["files"]["duel"])
        events=read(parent/key/"events.json",entry["log"])["duel"]["interventions"]
        matched.append(guard.protected(duel,base,events))
    require(len(matched)==1,"Không xác định duy nhất nguồn ID5")
    return matched[0]


def candidate(base,local,rig,hz,modes):
    interventions=recover(base,local,hz)
    intact=list(sparse.intact_views(local,(640,360),2))
    original,joins=transfer.rejoin(base,hz,interventions,intact=intact,enabled=True,strict=True)
    actions=guard.expand(base,joins)
    limited=guard.expand(base,joins,feet=list(feet_by_tick(local,rig,len(base))))
    _,_,second=next(long.candidate(base,local,rig,hz,["dominant"]))
    for mode in modes:
        rows,log=fusion.combine(base,limited if mode.startswith("rays") else actions,
                                second if mode.endswith("_long") else [],enabled=True)
        if mode=="strict":
            require(rows==original,"Sai tái lập nhánh strict của ID2")
        yield mode,rows,log


if __name__=="__main__":
    lab.main(pins,candidate)
