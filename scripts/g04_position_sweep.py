"""S03 · Các lô sức bền sau ID5, mỗi lô niêm phong rồi chấm ở tiến trình mới."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
from time import monotonic
import uuid

from scripts.g04_restart_sweep import ROOT, digest, read, save


def schedule():
    for seed in range(16):
        for j in range(3):
            mm=(25,50,100)[(seed+j)%3]
            for i in (0,1):
                yield ("point","camera")[(i+seed)%2],mm,seed


def validate(path,spec,key,scored=True):
    doc=read(path/"seal.json")
    if (doc["policy"]!=spec["policy"] or doc["parent"]!=spec["parent"]
            or [doc["kind"],doc["mm"],doc["seed"]]!=list(key)
            or list(doc["files"])!=spec["keys"]):
        raise ValueError("Lô sai đầu vào")
    for name,h in doc["files"].items():
        f=path/(name+".zlib")
        if not f.is_file() or f.is_symlink() or digest(f)!=h:
            raise ValueError("Sai dấu dự đoán")
    seal=digest(path/"seal.json")
    if not scored:
        return seal
    metrics=read(path/"metrics.json")
    if (metrics["seal"]!=seal or metrics["control"]!="id5" or metrics["release"]
            or list(metrics["results"])!=spec["keys"]):
        raise ValueError("Bộ chấm sai phiên")
    for arms in metrics["results"].values():
        if set(arms)!=set(spec["policy"]["modes"]):
            raise ValueError("Thiếu nhánh")
    return seal,digest(path/"metrics.json")


def completed(root,spec):
    out={}
    for file in root.glob("*/done.json"):
        row=read(file)
        key=tuple(row["case"])
        if (key in out or key not in schedule() or file.is_symlink() or file.parent.is_symlink()
                or row["exit"]!=0 or validate(file.parent,spec,key)!=(row["seal"],row["metrics"])):
            raise ValueError("Lô bị thay đổi hoặc trùng")
        out[key]=row
    return out


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("out","parent","control","python","data"):
        p.add_argument("--"+name,type=Path,required=True)
    p.add_argument("--until",required=True)
    p.add_argument("--resume",action="store_true")
    p.add_argument("--maximum",type=int)
    args=p.parse_args()
    root=args.out.resolve()
    parent=args.parent.resolve()
    deadline=datetime.fromisoformat(args.until)
    if deadline.tzinfo is None:
        raise ValueError("Thiếu múi giờ")
    policy=read(args.control/"seal.json")["policy"]
    keys=list(read(parent/"seal.json")["index"])
    if not keys or any("/" in k or "\\" in k or not k for k in keys):
        raise ValueError("Sai tên lô")
    spec=dict(policy=policy,keys=keys,parent=digest(parent/"seal.json"),
              driver=digest(Path(__file__)),control=digest(args.control/"seal.json"))
    validate(args.control,spec,("control",0,0))
    if args.resume:
        if read(root/"plan.json")!=spec:
            raise ValueError("Sai cấu hình tiếp tục")
    else:
        root.mkdir(exist_ok=False,parents=True)
        save(root/"plan.json",spec)
    done=completed(root,spec)
    env=dict(os.environ,SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),
             CUDA_VISIBLE_DEVICES="-1",OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",
             MKL_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    def remaining():
        return (deadline-datetime.now(timezone.utc)).total_seconds()
    cmd=[str(args.python.resolve()),"-X","utf8","-B","-m","scripts.g04_position_stress"]
    for case in schedule():
        if case in done:
            continue
        budget=max(160,max((v["seconds"]*1.5 for v in done.values()),default=0.))
        if (remaining()<budget or (root/"STOP").exists() or shutil.disk_usage(root).free<3*2**30
                or args.maximum is not None and len(done)>=args.maximum):
            break
        kind,mm,seed=case
        folder=root/f"{kind}-{mm}-{seed:02d}-{uuid.uuid4().hex[:10]}"
        t0=monotonic()
        started=datetime.now(timezone.utc).isoformat()
        print(started,folder.name,flush=True)
        with folder.with_suffix(".log").open("xb") as log:
            def invoke(stage,*params):
                command=cmd+[stage,str(parent),spec["parent"],str(folder),*map(str,params)]
                subprocess.run(command,env=env,stdout=log,stderr=subprocess.STDOUT,cwd=ROOT,
                               timeout=max(.1,min(900,remaining()-5)),check=True)
            invoke("predict","--kind",kind,"--mm",mm,"--seed",seed)
            pin=validate(folder,spec,case,False)
            invoke("score","--digest",pin)
        seal,metrics=validate(folder,spec,case)
        report=dict(case=list(case),input="synthetic",start=started,seconds=monotonic()-t0,
                    exit=0,seal=seal,metrics=metrics)
        save(folder/"done.json",report)
        done[case]=report
        print(len(done),case,round(report["seconds"],2),flush=True)
    if completed(root,spec)!=done:
        raise ValueError("Dữ liệu thay đổi trước tổng kết")
    save(root/("summary-"+uuid.uuid4().hex[:10]+".json"),
         dict(completed=len(done),planned=len(list(schedule())),until=args.until,release=False))


if __name__=="__main__":
    main()
