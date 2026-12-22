"""D30. Kiểm điều kiện đổi mã khi còn phương án ngang điểm. Không đọc nhãn."""
import argparse
import hashlib
import json
from pathlib import Path

from . import path_replay as replay, legacy, intervals, runtime, source
from packages.core2 import verified_cover as model

PARENT = "8dfba03f35459197957dd935d4677182f1a27b8f51701e9629125b61e5f580d0"


def settings():
    return dict(driver=runtime.pin(Path(__file__)),code=runtime.pin(Path(model.__file__)),parent=PARENT,
                source=source.TRACE,model=replay.config(),oracle=False,release=False)


def examine(key,info,root,a01):
    folder = root/"K19"/key
    base = info["files"]["control"]
    files = info["files"]["consensus"]
    original = runtime.verify(folder/"control.json",base["prediction"])
    reference = runtime.verify(folder/"consensus.json",files["prediction"])
    trace = runtime.verify(folder/"consensus-paths.json",files["paths"])
    before = runtime.verify(folder/"consensus-transitions.json",files["transitions"])
    if runtime.pin(folder/"consensus.jsonl.gz")!=base["evidence"] or files["evidence"]!=base["evidence"]:
        raise ValueError("Sai gốc nhóm")
    ticks = intervals.history(a01/key/"source.jsonl.gz",info["meta"])
    rows,delta,plans = model.refine(original,ticks,info["meta"]["fps"])
    intervals.immutable(original,rows)
    binary = json.dumps(rows,sort_keys=True,allow_nan=False,separators=(",",":"),ensure_ascii=False).encode("utf8")
    pin = hashlib.sha256(binary).hexdigest()
    if (any(list(map(tuple,trace[n]))!=plans[n] for n in ("first","second","old"))
            or plans["previous"]!=list(map(tuple,trace["final"]))
            or (pin==files["prediction"])!=(rows==reference and delta==before)):
        raise ValueError("Khác nghiệm gốc hoặc lệch dấu băm")
    losses = [d for plan in plans["plans"] for d in plan.get("loss",())]
    stats = dict(repeated=pin==files["prediction"],prediction=pin,edges=len(losses),
                 minimumLoss=min((min(d["primary"],d["secondary"]) for d in losses),default=None),
                 motionOnly=len(plans["exclusive"]),ties=sum(p["rejected"]=="ambiguous" for p in plans["plans"]))
    return dict(**stats,plans=plans,changes=delta)


def run(a01,root,out):
    cfg = settings()
    def lock():
        keep = runtime.verify(root/"K19/seal.json",PARENT)
        if (keep["config"]!=cfg["model"] or keep["index"].keys()!=source.index(a01).keys()
                or any(item["files"]["control"]["prediction"]!=old["files"]["stable"]["prediction"]
                       or item["meta"]!=old["meta"] or item["input"]!=old["input"]
                       for k,old in replay.inputs(a01,root).items() for item in (keep["index"][k],))):
            raise ValueError("Sai phiên nguồn")
        return keep
    inputs = lock()
    with legacy.protected():
        results = {k:examine(k,v,root,a01) for k,v in inputs["index"].items()}
    if cfg!=settings() or inputs!=lock():
        raise ValueError("Thay nguồn")
    match = all(v["repeated"] for v in results.values())
    for k,r in results.items():
        print(k,{n:v for n,v in r.items() if n not in ("plans","changes")})
    print(runtime.write(out,dict(results=results,allSame=match,config=cfg,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    run(**vars(p.parse_args()))
