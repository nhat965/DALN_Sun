"""S02 · Kiểm tra bàn giao mã sau khi xác minh hai lô không đổi ID."""
import argparse
from datetime import datetime,timezone
import os
from pathlib import Path
import shutil
import subprocess
from time import monotonic
import uuid

from scripts import g04_restart_sweep as base


def controls(native, renamed, smoke):
    policy=None
    saved={}
    original=None
    for folder,kind in ((native,"native"),(renamed,"bijective"),(smoke,"single")):
        seal=base.read(folder/"seal.json")
        pin=base.digest(folder/"seal.json")
        metrics=base.read(folder/"metrics.json")
        if policy is None:
            policy=seal["policy"]
        if (seal["policy"]!=policy or policy["protocol"]!=4 or seal["kind"]!=kind
                or seal["bins"]!=1 or seal["block"]!=0 or metrics["seal"]!=pin
                or set(metrics["results"])!=set(seal["index"]) or not seal["index"]):
            raise ValueError("Sai niêm phong đối chứng")
        base.verify_predictions(folder,seal)
        inputs={k:({f:v[f] for f in ("scope","meta","duel","observations","local")},
                   metrics["results"][k]["natural"]["idsSHA256"]) for k,v in seal["index"].items()}
        if original is None:
            original=inputs
        if original!=inputs:
            raise ValueError("Khác dữ liệu, phiên hoặc kết quả tự nhiên")
        for k,result in metrics["results"].items():
            if len(seal["index"][k]["files"])!=len(result["trials"]):
                raise ValueError("Sai số kịch bản")
            if not result["trials"]:
                raise ValueError("Lô rỗng")
            for trial in result["trials"]:
                if tuple(trial["arms"])!=("off","strict","subset"):
                    raise ValueError("Sai nhánh")
                if kind=="single":
                    for row in trial["arms"].values():
                        if row["actions"]["differentKey"] or row["actions"]["unknown"]:
                            raise ValueError("Nối sai hoặc không kiểm chứng được khóa thử khói")
                        if row["issues"] and row["idsSHA256"]!=result["natural"]["idsSHA256"]:
                            raise ValueError("Cảnh báo thử khói và chưa khôi phục đúng đối chứng")
                    continue
                if any(row["idsSHA256"]!=result["natural"]["idsSHA256"]
                       or any(row["actions"].values()) for row in trial["arms"].values()):
                    raise ValueError("Can thiệp vào đối chứng")
        saved[kind]=dict(seal=pin,metrics=base.digest(folder/"metrics.json"))
    return policy,saved


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ("out","native","renamed","smoke","parent","data","python"):
        parser.add_argument("--"+key,type=Path,required=True)
    parser.add_argument("--until",required=True)
    parser.add_argument("--bins",type=int,default=16)
    parser.add_argument("--resume",action="store_true")
    args=parser.parse_args()
    deadline=datetime.fromisoformat(args.until)
    if deadline.tzinfo is None:
        raise ValueError("Thiếu múi giờ")
    root=args.out.resolve()
    parent=args.parent.resolve()
    runner=args.python.resolve()
    policy,anchors=controls(args.native,args.renamed,args.smoke)
    spec=dict(driver=base.digest(Path(__file__)),policy=policy,bins=args.bins,
              protocol=base.digest(Path(base.__file__)),controls=anchors,
              parent=base.digest(parent/"seal.json"))
    plan=list(base.schedule(args.bins))
    if args.resume:
        if base.read(root/"plan.json")!=spec:
            raise ValueError("Mã hoặc đối chứng đã đổi")
    else:
        root.mkdir(parents=True,exist_ok=False)
        base.save(root/"plan.json",spec)
    finished=base.completed(root,spec)
    if not set(finished)<=set(plan):
        raise ValueError("Có lô ngoài kế hoạch")
    env=dict(os.environ,SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),
             CUDA_VISIBLE_DEVICES="-1",OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",
             MKL_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    def remaining():
        return (deadline-datetime.now(timezone.utc)).total_seconds()
    command=[str(runner),"-X","utf8","-B","-m","scripts.g04_handoff_study"]
    for kind,block in plan:
        if (kind,block) in finished:
            continue
        recent=max([r["seconds"] for (k,_),r in finished.items() if k==kind],default=0.)
        budget=max(1.25*recent,{"single":190,"double":390,"all":90}[kind])
        if remaining()<budget+30 or (root/"STOP").exists() or shutil.disk_usage(root).free<2**31:
            break
        folder=root/f"{kind}-{block:03d}-{uuid.uuid4().hex[:10]}"
        started=datetime.now(timezone.utc).isoformat()
        print(started,folder.name,flush=True)
        t0=monotonic()
        with folder.with_suffix(".log").open("xb") as stream:
            def invoke(*params):
                subprocess.run([*command,*map(str,params)],env=env,cwd=base.ROOT,
                               stdout=stream,stderr=subprocess.STDOUT,check=True,
                               timeout=max(.1,min(900,remaining()-10)))
            invoke("predict",folder,kind,"--bins",args.bins,"--block",block)
            if base.read(folder/"seal.json")["policy"]!=policy:
                raise ValueError("Mã dự đoán thay đổi trước chấm")
            invoke("score",folder,base.digest(folder/"seal.json"),parent)
        info=base.commit_trial(folder,policy,kind,block,args.bins,monotonic()-t0,started)
        finished[kind,block]=info
        print(len(finished),kind,block,round(info["seconds"],1),"giây",flush=True)
    verified=base.completed(root,spec)
    if verified!=finished:
        raise ValueError("Thay đổi sau khi chấm")
    base.save(root/("summary-"+uuid.uuid4().hex[:10]+".json"),
              dict(totals=base.summarize(finished),planned=len(plan),completed=len(finished),
                   at=datetime.now(timezone.utc).isoformat(),release=False,until=args.until))
    print("Hoàn thành",len(finished),"/",len(plan))


if __name__=="__main__":
    main()
