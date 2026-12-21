"""S06 · Giữ T27 nguyên trạng, xác minh cả 15 cách đặt biên khối."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
from time import monotonic
import uuid

from scripts.g04_restart_sweep import ROOT, read, digest, save
from scripts.export_overnight_evidence import verify_files

T27="235ae1eacbf03d4e2435201b77a321fad090f476cd55c590be2cc4077fc40b4d"
SCORE="294ebe7aae51a675db8673589a8a709a2e2e2dc7976e90fc69dd85950a91918e"
MODES=("id5_gap","full","no_next","local","extended")


def check(folder,spec,phase,control):
    seal=read(folder/"seal.json")
    scores=read(folder/"metrics.json")
    marker=digest(folder/"seal.json")
    if (type(phase) is not int or not 0<=phase<15 or seal["policy"]!=dict(spec["policy"],phase=phase)
            or marker!=scores["seal"] or scores["release"] is not False or scores["control"]!="id5_gap"
            or list(scores["results"])!=list(spec["index"]) or list(seal["index"])!=list(spec["index"])):
        raise ValueError("Sai giao thức pha")
    verify_files(folder,seal)
    for key,row in seal["index"].items():
        old=spec["index"][key]
        result=scores["results"][key]
        if (row["meta"]!=old["meta"] or row["meta"]["fps"]!=15 or tuple(result)!=MODES or
                tuple(row["files"])!=MODES or
                any(row["files"][m]!=old["files"][m] or result[m]!=control[key][m] for m in MODES[:2])):
            raise ValueError("Khác đối chứng, phiên hoặc tập nhánh")
    return marker,digest(folder/"metrics.json")


def completed(root,spec,control):
    done={}
    for p in root.glob("*/done.json"):
        record=read(p)
        phase=record["phase"]
        if (phase in done or phase==0 or record["exit"]!=0 or p.parent.is_symlink() or
                check(p.parent,spec,phase,control)!=(record["seal"],record["metrics"])):
            raise ValueError("Trùng hoặc sai lô")
        done[phase]=record
    return done


def reference(folder):
    if digest(folder/"seal.json")!=T27 or digest(folder/"metrics.json")!=SCORE:
        raise ValueError("Sai pha gốc T27")
    spec=read(folder/"seal.json")
    control=read(folder/"metrics.json")["results"]
    check(folder,spec,0,control)
    return spec,control


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("out","control","parent","python","data"):
        parser.add_argument("--"+name,type=Path,required=True)
    parser.add_argument("--until",required=True)
    parser.add_argument("--resume",action="store_true")
    args=parser.parse_args()
    limit=datetime.fromisoformat(args.until)
    if limit.tzinfo is None:
        raise ValueError("Thiếu múi giờ")
    spec,control=reference(args.control)
    root=args.out.resolve()
    plan=dict(control=T27,score=SCORE,driver=digest(Path(__file__)),
              parent=digest(args.parent/"seal.json"),phases=list(range(1,15)))
    if plan["parent"]!=spec["policy"]["seal"]:
        raise ValueError("Sai phiên cha")
    if args.resume:
        if read(root/"plan.json")!=plan:
            raise ValueError("Khác kế hoạch")
    else:
        root.mkdir(parents=True,exist_ok=False)
        save(root/"plan.json",plan)
    done=completed(root,spec,control)
    env=dict(os.environ,SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),CUDA_VISIBLE_DEVICES="-1",
             OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",MKL_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    cmd=[str(args.python.resolve()),"-X","utf8","-B","-m","scripts.g04_windowed_study"]
    def remaining():
        return (limit-datetime.now(timezone.utc)).total_seconds()
    for phase in plan["phases"]:
        if phase in done:
            continue
        if remaining()<300 or (root/"STOP").exists() or shutil.disk_usage(root).free<3*2**30:
            break
        env["SMARTSTORE_BLOCK_PHASE"]=str(phase)
        out=root/f"phase-{phase:02d}-{uuid.uuid4().hex[:8]}"
        begin=monotonic()
        start=datetime.now(timezone.utc).isoformat()
        print(start,out.name,flush=True)
        with out.with_suffix(".log").open("xb") as log:
            for mode in ("predict","score"):
                action=[*cmd,mode,str(args.parent.resolve()),str(out)]
                if mode=="score":
                    action.append(digest(out/"seal.json"))
                subprocess.run(action,env=env,cwd=ROOT,check=True,stdout=log,stderr=subprocess.STDOUT,
                               timeout=min(600,max(.1,remaining()-10)))
        seal,scores=check(out,spec,phase,control)
        row=dict(phase=phase,seal=seal,metrics=scores,exit=0,start=start,seconds=monotonic()-begin)
        save(out/"done.json",row)
        done[phase]=row
        print(phase,round(row["seconds"],2),flush=True)
    if completed(root,spec,control)!=done:
        raise ValueError("Thay đổi sau khi chấm")
    save(root/("summary-"+uuid.uuid4().hex[:10]+".json"),
         dict(planned=15,includingT27=len(done)+1,release=False))


if __name__=="__main__":
    main()
