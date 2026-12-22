"""S09 · Kiểm T33 bằng đúng bộ chấm S07 với các lô từ S03 đã niêm phong."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from time import monotonic
from unittest.mock import patch
import uuid

from scripts import g04_history_stress as protocol
from scripts.g04_restart_sweep import ROOT, save, read, digest

T33 = "b6b4645d6e3dabd5941a1ed1610e62dec29a4c611919d71413a05ba1c18fd0d4"
SCORES = "6696eea216dbbbaa420b129b3c8be26f688af65bcb967e87a778b55d59473acb"
MODES = ("id5_gap","context_union")
require = protocol.require


@contextmanager
def contract():
    """Cấu hình nhánh trong tiến trình riêng. Không đổi phép tính điểm hoặc đối chứng."""
    with (patch.object(protocol,"T29",T33), patch.object(protocol,"SCORES",SCORES),
          patch.object(protocol,"MODES",MODES)):
        yield


def completed(folder,plan):
    with contract():
        return protocol.completed(folder,plan)


def sweep(args):
    limit = datetime.fromisoformat(args.until)
    require(limit.tzinfo is not None,"Cần múi giờ")
    def remain():
        return (limit-datetime.now(timezone.utc)).total_seconds()
    env = dict(os.environ,SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),CUDA_VISIBLE_DEVICES="-1",
               OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",MKL_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    cmd = [str(args.python.resolve()),"-X","utf8","-B","-m","scripts.g04_union_stress"]
    def invoke(*params,**opts):
        return subprocess.run(cmd+list(map(str,params)),cwd=ROOT,env=env,check=True,
                              timeout=min(600,max(.1,remain()-10)),**opts)
    index, inputs, keys = protocol.joint.sources(args.source,args.control)
    spec = dict(policy=json.loads(invoke("policy",stdout=subprocess.PIPE).stdout),inputs=inputs,keys=keys)
    folder = args.out.resolve()
    if args.resume:
        require(read(folder/"plan.json")==spec,"Kế hoạch thay đổi")
    else:
        folder.mkdir(parents=True,exist_ok=False)
        save(folder/"plan.json",spec)
    done = completed(folder,spec)
    for case in protocol.CASES:
        if case in done:
            continue
        if remain()<160 or (folder/"STOP").exists() or shutil.disk_usage(folder).free<3*2**30:
            break
        name = protocol.joint.case_name(case)
        src = index[case].resolve()
        require(digest(src/"metrics.json")==inputs[name]["metrics"],"S03 bị thay đổi")
        out = folder/(name+"-"+uuid.uuid4().hex[:10])
        params = [args.parent.resolve(),src,out,inputs[name]["seal"],*case]
        start = datetime.now(timezone.utc).isoformat()
        begin = monotonic()
        print(start,out.name,flush=True)
        with out.with_suffix(".log").open("xb") as log:
            invoke("predict",*params,stdout=log,stderr=subprocess.STDOUT)
            invoke("score",*params,digest(out/"seal.json"),stdout=log,stderr=subprocess.STDOUT)
        with contract():
            seal,metrics = protocol.validate(out,spec,case)
        row = dict(start=start,seconds=monotonic()-begin,exit=0,case=list(case),seal=seal,metrics=metrics)
        save(out/"done.json",row)
        done[case] = row
        print(len(done),name,round(row["seconds"],2),flush=True)
    require(done == completed(folder,spec),"Sai kiểm tra cuối")
    save(folder/("summary-"+uuid.uuid4().hex[:10]+".json"),
         dict(completed=len(done),planned=len(index),release=False))


def main():
    if sys.argv[1:2] == ["sweep"]:
        parser = argparse.ArgumentParser(description=__doc__)
        for field in ("parent","control","source","data","python","out"):
            parser.add_argument("--"+field,type=Path,required=True)
        parser.add_argument("--until",required=True)
        parser.add_argument("--resume",action="store_true")
        return sweep(parser.parse_args(sys.argv[2:]))
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]
    from scripts import g04_history_study as origin, g04_union_study as trial
    original_policy = protocol.policy
    original_pins = origin.pins

    def pins():
        # T33 dùng lại mã T29. Kiểm dấu mã gốc trong khi dựng thông số.
        with patch.object(origin,"pins",original_pins):
            return trial.pins()

    def policy():
        return dict(original_policy(),adapter=digest(Path(__file__)),study="S09")

    with (contract(), patch.object(origin,"pins",pins),patch.object(origin,"candidate",trial.candidate),
          patch.object(protocol,"policy",policy)):
        protocol.main()


if __name__ == "__main__":
    main()
