"""R20. Khóa điều kiện hội tụ và lặp trước khi đọc bảng điểm K16R."""
import argparse
import json
from math import isfinite
from pathlib import Path

from . import runtime,segment_replay as replay,segment_input as io

INITIAL = "7de40c0cc03b863ec4d9f825be4114987574a0ff0d73d22bc77107c845d8cfed"


def verify(original,models):
    if (set(models)!=set(replay.FIT) or original["train"]!="retail0-c" or
            set(original["models"])!=set(replay.segment.SETS)):
        raise ValueError("Thiếu nguồn fit")
    changes = {}
    for train,fit in models.items():
        if fit["train"]!=train or set(fit["models"])!=set(replay.segment.SETS):
            raise ValueError("Thiếu tầng")
        for name,result in fit["models"].items():
            if (not 0<=result["norm"]<1e-5 or not isfinite(result["cost"]) or result["cost"]<0
                    or not 0<=result["steps"]<=500):
                raise ValueError("Không hội tụ")
            if train==original["train"]:
                diff = result["cost"]-original["models"][name]["cost"]
                if not isfinite(diff) or diff>1e-6:
                    raise ValueError("Tăng mục tiêu fit A")
                changes[name] = diff
    return changes


def check(root,original):
    prior = runtime.verify(root/"K16-fit-A/fit.json",INITIAL)
    runtime.verify(root/"K16-fit-A-repeat/fit.json",INITIAL)
    fits = {}
    for train,pin in replay.FIT.items():
        base = replay.LOCATIONS[train]
        fits[train] = runtime.verify(root/base/"fit.json",pin)
        runtime.verify(root/(base+"-repeat")/"fit.json",pin)
        for suffix in ("","-repeat"):
            item = base+suffix
            if json.loads((root/(item+".json")).read_bytes())["exit"]!=0:
                raise ValueError("Fit thất bại")
    for key in original:
        train = io.edge_model.fold(key)
        io.verify(fits[train],key,original,replay.FIT[train],replay.FIT,replay.TRAINER)
    if any(fits[prior["train"]][k]!=prior[k] for k in
           ("input","voted","eligible","config","targets","recording","dependencies")):
        raise ValueError("Không cùng mục tiêu hoặc dữ liệu")
    return verify(prior,fits)


def run(a01,root,out):
    original,_,_ = replay.inputs(a01,root)
    changes = check(root,original)
    print(changes)
    print(runtime.write(out,dict(initial=INITIAL,checked=replay.FIT,comparison=changes,release=False,
                trace=io.source.TRACE,driver=runtime.pin(Path(__file__)))))


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        cli.add_argument(k,type=Path)
    run(**vars(cli.parse_args()))
