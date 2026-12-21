"""Kiểm tra độ bền G04 với các lần cấp lại mã giả lập, một lô CPU tại một thời điểm.

Chỉ dùng tập phát triển, không dùng dịch vụ nền. Điểm tiếp tục là các tệp
done.json bất biến. Đặt hạn có múi giờ, lệnh dừng khi không đủ thời gian.
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
from time import monotonic
import uuid


ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def save(path, data):
    # Cùng hệ tệp, công bố nguyên tử và không ghi đè kết quả đã có.
    tmp = path.with_name("."+path.name+"-"+uuid.uuid4().hex+".partial")
    with tmp.open("x",encoding="utf-8") as f:
        json.dump(data,f,indent=2,ensure_ascii=False,allow_nan=False)
        f.flush()
        os.fsync(f.fileno())
    if os.name=="nt":
        tmp.rename(path)
    else:
        os.link(tmp,path)
        tmp.unlink()


def schedule(bins):
    """Đảo bit để các lô đầu cũng rải đều theo thời gian và loại sự cố."""
    if type(bins) is not int or not 2<=bins<=128 or bins&(bins-1):
        raise ValueError("Chọn số khoảng là lũy thừa hai trong [2,128]")
    for i in range(bins):
        block = int(format(i,"0%db"%(bins.bit_length()-1))[::-1],2)
        for kind in ("single","double","all"):
            yield kind,block


def score_counts(trials):
    acc = defaultdict(Counter)
    for key,item in trials.items():
        natural = item["natural"]
        for case in item["trials"]:
            off = case["arms"]["off"]
            for name,v in case["arms"].items():
                c = acc[key+"/"+name]
                c["cases"] += 1
                c["different"] += int(v["idsSHA256"]!=off["idsSHA256"])
                c["restored"] += int(v["idsSHA256"]==natural["idsSHA256"]!=off["idsSHA256"])
                c["disturbed"] += int(natural["idsSHA256"]!=off["idsSHA256"])
                c["negative"] += int(bool(v["issues"]))
                c.update(v["actions"])
                for field in ("switches","changesAfterGap","idtp","fragments","missing","complete"):
                    delta = v[field]-off[field]
                    c[field+"Delta"] += delta
                    c[field+"Up"] += int(delta>0)
                    c[field+"Down"] += int(delta<0)
                    c[field+"VsNative"] += v[field]-natural[field]
                for k in ("adjacent","gap"):
                    for f,n in v["vsOff"][k].items():
                        c[k+"_"+f] += n
    return {k:dict(v) for k,v in acc.items()}


def verify_predictions(folder,seal):
    for key,meta in seal["index"].items():
        if not key or "/" in key or "\\" in key or key in (".",".."):
            raise ValueError("Sai tên đầu vào")
        if not meta["files"]:
            raise ValueError("Thiếu dự đoán")
        for i,pin in enumerate(meta["files"]):
            file=folder/key/f"{i}.zlib"
            if file.parent.is_symlink() or file.is_symlink() or not file.is_file() or digest(file)!=pin:
                raise ValueError("Mất hoặc sai hash dự đoán "+str(file))


def commit_trial(folder, protocol, kind, block, bins, elapsed, started):
    seal = read(folder/"seal.json")
    metrics = read(folder/"metrics.json")
    pin = digest(folder/"seal.json")
    if not (metrics["seal"]==pin and seal["policy"]==protocol and
            (seal["kind"],seal["block"],seal["bins"])==(kind,block,bins)
            and set(metrics["results"])==set(seal["index"])):
        raise ValueError("Lô sai giao thức")
    verify_predictions(folder,seal)
    summary = score_counts(metrics["results"])
    info = dict(kind=kind,block=block,bins=bins,source="synthetic",seal=pin,
                metrics=digest(folder/"metrics.json"),summary=summary,seconds=elapsed,
                start=started,stop=datetime.now(timezone.utc).isoformat(),exit=0)
    save(folder/"done.json",info)
    return info


def completed(root, spec):
    finished = {}
    for file in sorted(root.glob("*/done.json")):
        if file.is_symlink() or file.parent.is_symlink():
            raise ValueError("Không dùng liên kết")
        info = read(file)
        folder = file.parent
        seal = read(folder/"seal.json")
        metrics = read(folder/"metrics.json")
        key = (info["kind"],info["block"])
        if (key in finished or info["bins"]!=spec["bins"] or
            info["seal"]!=digest(folder/"seal.json") or info["metrics"]!=digest(folder/"metrics.json")
            or seal["policy"]!=spec["policy"] or info["summary"]!=score_counts(metrics["results"])
            or key!=(seal["kind"],seal["block"]) or seal["bins"]!=info["bins"]
            or metrics["seal"]!=info["seal"] or info["exit"]!=0):
            raise ValueError("Dữ liệu tiếp tục bị thay đổi")
        verify_predictions(folder,seal)
        finished[key]=info
    return finished


def summarize(finished):
    totals = defaultdict(Counter)
    for (kind,_),info in finished.items():
        for name,counts in info["summary"].items():
            totals[kind+"/"+name].update(counts)
    return {k:dict(v) for k,v in totals.items()}


def main(args):
    deadline = datetime.fromisoformat(args.until)
    if deadline.tzinfo is None:
        raise ValueError("Cần múi giờ")
    root = args.out.resolve()
    parent = args.parent.resolve()
    runner = args.python.resolve()
    if not runner.is_file() or not (parent/"seal.json").is_file():
        raise ValueError("Thiếu Python hoặc lô Duel")
    plan = list(schedule(args.bins))
    policy = read(args.control/"seal.json")["policy"]
    if (read(args.control/"metrics.json")["seal"]!=digest(args.control/"seal.json")
            or read(args.control/"seal.json")["kind"]!="native"):
        raise ValueError("Thiếu đối chứng")
    spec = dict(bins=args.bins, policy=policy, driver=digest(Path(__file__)),
                control=digest(args.control/"seal.json"), parent=digest(parent/"seal.json"),
                revision=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip())
    if args.resume:
        stored = read(root/"plan.json")
        # Phiên bản đầu khác đúng cơ chế ghi và kiểm tra tính toàn vẹn.
        old="98bce851539f1498d972a1aa52e53102f8573f6774bb48f7a6d6bae9c85bf1ad"
        if (stored["driver"] not in (spec["driver"],old) or
                any(stored[k]!=v for k,v in spec.items() if k not in ("revision","driver"))):
            raise ValueError("Không tiếp tục khi đổi mã hoặc số khoảng")
        save(root/("resume-"+uuid.uuid4().hex[:10]+".json"),spec)
    else:
        root.mkdir(exist_ok=False,parents=True)
        save(root/"plan.json",spec)
    finished = completed(root,spec)
    env = dict(os.environ, SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),CUDA_VISIBLE_DEVICES="-1",
               OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    clock = lambda: (deadline-datetime.now(timezone.utc)).total_seconds()
    for kind,block in plan:
        if (kind,block) in finished:
            continue
        # Tránh lặp lại lỗi hệ thống, không nhận kết quả lô dở dang.
        expected = [q["seconds"] for (k,_),q in finished.items() if k==kind]
        budget = max({"single":160,"double":345,"all":80}[kind],max(expected,default=0)*1.25)
        if clock() < budget+15 or (root/"STOP").exists() or shutil.disk_usage(root).free < 2**31:
            break
        if args.maximum is not None and len(finished)>=args.maximum:
            break
        folder = root/f"{kind}-{block:03d}-{uuid.uuid4().hex[:10]}"
        started = datetime.now(timezone.utc).isoformat()
        print(started,folder.name,"bắt đầu",flush=True)
        t0=monotonic()
        base = [str(runner),"-X","utf8","-B","-m","scripts.g04_restart_study"]
        with folder.with_suffix(".log").open("xb") as log:
            def invoke(command):
                subprocess.run(base+command,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT,env=env,
                               check=True,timeout=max(.1,min(clock()-2,900)))
            invoke(["predict",str(folder),kind,"--bins",str(args.bins),"--block",str(block)])
            if read(folder/"seal.json")["policy"]!=policy:
                raise ValueError("Sai mã dự đoán, dừng trước chấm")
            invoke(["score",str(folder),digest(folder/"seal.json"),str(parent)])
        info = commit_trial(folder,policy,kind,block,args.bins,monotonic()-t0,started)
        finished[kind,block]=info
        print(len(finished),kind,block,round(info["seconds"],1),"giây",flush=True)
    save(root/("summary-"+uuid.uuid4().hex[:10]+".json"),
         dict(at=datetime.now(timezone.utc).isoformat(),until=args.until,completed=len(finished),
              planned=len(plan),totals=summarize(finished),release=False))
    print("Đã xong",len(finished),"/",len(plan))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("out","control","parent","data","python"):
        p.add_argument("--"+key,type=Path,required=True)
    p.add_argument("--until",required=True)
    p.add_argument("--bins",type=int,default=32)
    p.add_argument("--maximum",type=int)
    p.add_argument("--resume",action="store_true")
    main(p.parse_args())
