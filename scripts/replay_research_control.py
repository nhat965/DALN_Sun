"""Tái lập Core 1.0 và các đối chứng G04-ID5 đã niêm phong vào thư mục mới."""
from pathlib import Path
import argparse
import json
import os
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
PREDICTIONS = "d8f2879ab750e13e4df05ac54b880c7a279286aaf65ee5bd5d18b8210d661d9b"
METRICS = "9667305d8b1492ab18507981a1d030b19489f8d46030f3823903745b85b25ee8"


def replay(out,parent):
    from scripts import core_ai_replay as core
    from scripts import g04_duel_preassociation as prior
    from scripts.simulation.market_ai_release import sha, require

    (out/"reports/generated").mkdir(parents=True,exist_ok=False)
    with patch.object(core,"ROOT",out):
        core.run()
    config=json.loads(core.SPEC.read_bytes())
    path=out/"reports/generated"/config["id"]/"predictions.json"
    require(sha(path)==config["prediction"] and sha(ROOT/config["evidence"])==config["evidenceSHA256"],
            "Sai phiên bản Core")
    packets=prior.verify(parent,PREDICTIONS)
    from scripts import g04_duel_preassociation_score as score
    controls=("duel","settle_history","settle_history_recover")
    old=prior.run.source.read(parent/"metrics.json",METRICS)["results"]
    result={}
    for key,(meta,local,arms,logs) in packets.items():
        m=score.evaluate(meta,local,{k:arms[k] for k in controls},logs)
        require(all(m[k]==old[key][k] for k in controls),"Chỉ số ID5 thay đổi")
        result[key]=m
    refs,_=score.s.audit.references("retail0-c")
    metric=prior.run.source.baseline.scoring.metrics(json.loads(path.read_bytes())["frames"],refs,config["fps"])
    print("Core",metric)
    print(prior.run.publish(out/"baseline.json",dict(results=result,core=metric,seed=None,training=False)))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("output",type=Path)
    p.add_argument("--parent",type=Path,required=True)
    p.add_argument("--retail",type=Path,required=True)
    args=p.parse_args()
    if not args.parent.is_dir() or not args.retail.is_dir():
        p.error("Thiếu thư mục dữ liệu")
    if args.output.exists():
        p.error("Cần thư mục đầu ra mới")
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]
    os.environ.update(SMARTSTORE_MMPTRACK_ROOT=str(args.retail.resolve()),CUDA_VISIBLE_DEVICES="-1",
                      OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1")
    replay(args.output.resolve(),args.parent.resolve())


if __name__=="__main__":
    main()
