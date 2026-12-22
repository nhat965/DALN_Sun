"""S08 · Đo độ bền và đối chiếu từng ca với S02b, giữ bộ chấm S01."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
from time import monotonic
import uuid

from scripts import g04_restart_sweep as base


def anchors(args):
    saved = {}
    policy = None
    for folder, kind in ((args.native,"native"),(args.renamed,"bijective"),(args.smoke,"single")):
        seal = base.read(folder/"seal.json")
        doc = base.read(folder/"metrics.json")
        if policy is None:
            policy = seal["policy"]
        if (policy != seal["policy"] or policy["protocol"] != 8 or seal["kind"] != kind
                or (seal["block"],seal["bins"]) != (0,1) or doc["seal"] != base.digest(folder/"seal.json")
                or not doc["results"] or doc["results"].keys() != seal["index"].keys()):
            raise ValueError("Sai đối chứng")
        base.verify_predictions(folder,seal)
        saved[kind] = [doc["seal"],base.digest(folder/"metrics.json")]
        for key, result in doc["results"].items():
            if not result["trials"] or len(result["trials"]) != len(seal["index"][key]["files"]):
                raise ValueError("Thiếu ca kiểm tra")
            for trial in result["trials"]:
                if list(trial["arms"]) != ["off","subset","witness"]:
                    raise ValueError("Sai nhánh")
                for row in trial["arms"].values():
                    if row["actions"]["differentKey"] or row["actions"]["unknown"]:
                        raise ValueError("Nối sai hoặc chưa kiểm chứng")
                    if kind != "single" and (any(row["actions"].values())
                                             or row["idsSHA256"] != result["natural"]["idsSHA256"]):
                        raise ValueError("Can thiệp vào đối chứng")
    return policy, saved


def verify_pairs(old, new):
    if not old or old.keys() != new.keys():
        raise ValueError("Sai tập phiên")
    for key, left in old.items():
        right = new[key]
        if left["natural"] != right["natural"] or not left["trials"]:
            raise ValueError("Đối chứng tự nhiên thay đổi")
        for x,y in zip(left["trials"],right["trials"],strict=True):
            if x["t"] != y["t"] or x["cameras"] != y["cameras"]:
                raise ValueError("Lệch camera hoặc khung hình")
            for name in ("off","subset"):
                def comparable(trial):
                    return {k:v for k,v in trial["arms"][name].items() if k != "repairSeconds"}
                if comparable(x) != comparable(y):
                    raise ValueError("Khác nhánh đối chứng S02b")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("out","native","renamed","smoke","parent","data","python","reference"):
        parser.add_argument("--"+name,type=Path,required=True)
    parser.add_argument("--resume",action="store_true")
    parser.add_argument("--until",required=True)
    args = parser.parse_args()
    deadline = datetime.fromisoformat(args.until)
    if deadline.tzinfo is None:
        raise ValueError("Thiếu múi giờ")
    def remaining():
        return (deadline-datetime.now(timezone.utc)).total_seconds()
    policy, controls = anchors(args)
    old = base.read(args.reference/"plan.json")
    previous = base.completed(args.reference,old)
    plan = list(base.schedule(old["bins"]))
    if (old["bins"] != 16 or old["policy"]["protocol"] != 4 or set(previous) != set(plan)
            or old["parent"] != base.digest(args.parent/"seal.json")):
        raise ValueError("Sai mốc S02b")
    refs = {(r["kind"],r["block"]):p.parent for p in args.reference.glob("*/done.json")
            if (r:=base.read(p))}
    spec = dict(bins=old["bins"],policy=policy,controls=controls,parent=old["parent"],
                driver=base.digest(Path(__file__)),protocol=base.digest(Path(base.__file__)),
                reference={f"{k}/{b}":previous[k,b]["metrics"] for k,b in plan})
    root = args.out.resolve()
    if args.resume:
        if base.read(root/"plan.json") != spec:
            raise ValueError("Kế hoạch đã thay đổi")
    else:
        root.mkdir(parents=True,exist_ok=False)
        base.save(root/"plan.json",spec)
    done = base.completed(root,spec)
    if not set(done) <= set(plan):
        raise ValueError("Ngoài lịch kiểm thử")
    env = dict(os.environ,SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),CUDA_VISIBLE_DEVICES="-1",
               OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",MKL_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    command = [str(args.python.resolve()),"-X","utf8","-B","-m","scripts.g04_witness_study"]
    for kind, block in plan:
        if (kind,block) in done:
            continue
        budget = max(80,previous[kind,block]["seconds"]*1.5)
        if remaining() < budget+30 or (root/"STOP").exists() or shutil.disk_usage(root).free < 2**31:
            break
        out = root/f"{kind}-{block:03d}-{uuid.uuid4().hex[:10]}"
        start = datetime.now(timezone.utc).isoformat()
        begin = monotonic()
        print(start,out.name,flush=True)
        with out.with_suffix(".log").open("xb") as log:
            def invoke(*parts):
                subprocess.run(command+list(map(str,parts)),check=True,env=env,cwd=base.ROOT,
                               stdout=log,stderr=subprocess.STDOUT,timeout=max(.1,min(900,remaining()-10)))
            invoke("predict",out,kind,"--bins",spec["bins"],"--block",block)
            if base.read(out/"seal.json")["policy"] != policy:
                raise ValueError("Chính sách thay đổi")
            invoke("score",out,base.digest(out/"seal.json"),args.parent.resolve())
        ref = refs[kind,block]/"metrics.json"
        if base.digest(ref) != previous[kind,block]["metrics"]:
            raise ValueError("Thay đổi tệp tham chiếu")
        verify_pairs(base.read(ref)["results"],base.read(out/"metrics.json")["results"])
        row = base.commit_trial(out,policy,kind,block,spec["bins"],monotonic()-begin,start)
        done[kind,block] = row
        print(len(done),kind,block,round(row["seconds"],2),flush=True)
    if done != base.completed(root,spec):
        raise ValueError("Thay đổi sau khi chấm")
    base.save(root/("summary-"+uuid.uuid4().hex[:10]+".json"),
              dict(completed=len(done),planned=len(plan),release=False,totals=base.summarize(done)))


if __name__ == "__main__":
    main()
