"""S05 · Đánh giá T25 trên chính các dự đoán ID5 gap đã khóa của S03."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from time import monotonic
from unittest.mock import patch
import uuid
import zlib

from scripts import g04_position_sweep as original
from scripts.g04_restart_sweep import ROOT, digest, read, save

T25 = "568862ff68a9156316351851d52fa3641f54fe7c37dddfd4866a994ff2f83d18"
METRICS = "454431c98496bb9ba5ca3d14c2454640ebec22cfaeed47c4a4810927eb49abd0"
CONTROL = "id5_gap"
MODES = (CONTROL,"joint")
ZERO = ("control",0,0)


def require(ok, why):
    if not ok:
        raise ValueError(why)


def policy():
    from scripts import g04_independent_study as t25
    return dict(driver=digest(Path(__file__)), upstream=t25.pins(), modes=list(MODES),
                reader=digest(Path(original.__file__)), release=False, training=False,
                input="synthetic", reference="reconstructed", physicalSyncVerified=False)


def checked_input(parent, source, case):
    doc = read(parent/"seal.json")
    require(digest(parent/"seal.json")==T25 and digest(parent/"metrics.json")==METRICS,
            "Sai phiên T25")
    from scripts import g04_independent_study as t25
    require(doc["policy"]==t25.pins(), "Thay đổi mã T25")
    meta = read(source/"seal.json")
    require(meta["parent"]==doc["policy"]["seal"] and
            tuple(doc["index"])==tuple(meta["files"])==t25.lab.source.KEYS and
            (meta["kind"],meta["mm"],meta["seed"])==case, "Lệch phiên S03")
    return doc["index"],meta["files"]


def predict(parent,source,case,out):
    from scripts import g04_independent_study as t25
    from scripts import g04_position_stress as prev
    spec = policy()
    entries,files = checked_input(parent,source,case)
    require(read(source/"seal.json")["policy"]==prev.config(),"Sai cấu hình nguồn")
    out.mkdir(parents=True,exist_ok=False)
    packed = {}
    run = t25.lab.run
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        for key,item in entries.items():
            local,rig,_,meta = run.inputs(key)
            require(meta==item["meta"],"Đổi nguồn quan sát")
            blob = (source/(key+".zlib")).read_bytes()
            require(sha256(blob).hexdigest()==files[key],"Thay đổi dự đoán S03")
            base = json.loads(zlib.decompress(blob))["arms"][CONTROL]
            _,rows,events = next(t25.candidate(base,local,rig,meta["fps"],["joint"]))
            for a,b in zip(base,rows,strict=True):
                require(run.model.check_frame(a)==run.model.check_frame(b),"Thay đổi tập nguồn")
            data = {CONTROL:base,"joint":rows}
            if case==ZERO:
                for mode,result in data.items():
                    require(result==run.source.read(parent/key/(mode+".json"),item["files"][mode]),
                            "Sai đối chứng không nhiễu")
            logs = {k:dict(fusion=events if k=="joint" else [],positions=[],cuts=[],recovery=[])
                    for k in MODES}
            payload = prev.payload(data,logs)
            with (out/(key+".zlib")).open("xb") as f:
                f.write(payload)
            packed[key] = sha256(payload).hexdigest()
    require(spec==policy(),"Mã thay đổi")
    save(out/"seal.json",dict(parent=T25,case=list(case),source=digest(source/"seal.json"),
                             files=packed,policy=spec))


def score(parent,source,case,out,pin):
    from scripts import g04_independent_study as t25
    run = t25.lab.run
    entries,_ = checked_input(parent,source,case)
    spec = policy()
    seal = run.source.read(out/"seal.json",pin)
    require(seal["policy"]==spec and seal["parent"]==T25 and seal["case"]==list(case)
            and seal["source"]==digest(source/"seal.json") and seal["files"].keys()==entries.keys(),
            "Sai niêm phong S05")
    previous = read(source/"metrics.json")
    require(previous["seal"]==seal["source"],"Sai đối chứng")
    for key,sha in seal["files"].items():
        require(digest(out/(key+".zlib"))==sha,"Thay đổi dự đoán")
    results = {}
    for key,entry in entries.items():
        blob = (out/(key+".zlib")).read_bytes()
        require(sha256(blob).hexdigest()==seal["files"][key],"Lệch dự đoán sau niêm phong")
        sample = json.loads(zlib.decompress(blob))
        local,_,_,meta = run.inputs(key)
        require(meta==entry["meta"],"Lệch nhịp")
        def old_names(group):
            return {"duel":sample[group][CONTROL],"joint":sample[group]["joint"]}
        scores = t25.lab.evaluator.evaluate(meta,local,old_names("arms"),old_names("logs"))
        scores[CONTROL] = scores.pop("duel")
        for field in ("switches","changesAfterGap","duplicateTicks","conflictingGroups","idtp",
                      "tp","fp","fn","mae","idf1","missing","same","other","complete","source"):
            require(scores[CONTROL][field]==previous["results"][key][CONTROL][field],
                    "Sai chấm đối chứng S03")
        for mode,m in scores.items():
            m["mergedGroups"] = len(sample["logs"][mode]["fusion"])
        if case==ZERO:
            truth = read(parent/"metrics.json")["results"][key]
            require(all(scores[m]==truth[m] for m in MODES),"Không tái lập điểm T25")
        results[key]=scores
    require(policy()==spec,"Mã chấm thay đổi")
    save(out/"metrics.json",dict(seal=pin,results=results,control=CONTROL,release=False,status="BLOCKED"))


def validate(path, spec, case):
    seal = read(path/"seal.json")
    metrics = read(path/"metrics.json")
    name = case_name(case)
    require(not path.is_symlink() and seal["case"]==list(case) and
            seal["source"]==spec["inputs"][name]["seal"] and seal["parent"]==T25 and
            seal["policy"]==spec["policy"] and metrics["seal"]==digest(path/"seal.json") and
            metrics["release"] is False and metrics["control"]==CONTROL and
            list(seal["files"])==list(metrics["results"])==spec["keys"], "Sai lô S05")
    for key,h in seal["files"].items():
        file = path/(key+".zlib")
        require(set(metrics["results"][key])==set(MODES) and not file.is_symlink()
                and digest(file)==h,"Thiếu hoặc sai nhánh")
    return metrics["seal"],digest(path/"metrics.json")


def case_name(case):
    return "%s-%03d-%02d"%tuple(case)


def completed(root,spec):
    result = {}
    planned = {ZERO,*original.schedule()}
    for p in root.glob("*/done.json"):
        row = read(p)
        k = tuple(row["case"])
        require(k in planned and k not in result and not p.is_symlink() and row["exit"]==0 and
                validate(p.parent,spec,k)==(row["seal"],row["metrics"]),"Lô trùng hoặc không hợp lệ")
        result[k]=row
    return result


def sources(folder,control):
    spec = read(folder/"plan.json")
    done = original.completed(folder,spec)
    require(set(done)==set(original.schedule()),"S03 chưa đủ lô")
    index = {tuple(read(p)["case"]):p.parent for p in folder.glob("*/done.json")}
    index[ZERO]=control
    inputs = {}
    for k,path in index.items():
        seal,metrics=original.validate(path,spec,k)
        if k==ZERO:
            require(seal==spec["control"],"Sai lô không nhiễu")
        else:
            require((seal,metrics)==(done[k]["seal"],done[k]["metrics"]),"S03 thay đổi")
        inputs[case_name(k)]=dict(seal=seal,metrics=metrics)
    return index,inputs,spec["keys"]


def batches(args):
    folder=args.out.resolve()
    deadline=datetime.fromisoformat(args.until)
    require(deadline.tzinfo is not None,"Thiếu múi giờ")
    def remain():
        return (deadline-datetime.now(timezone.utc)).total_seconds()
    env=dict(os.environ,SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()),CUDA_VISIBLE_DEVICES="-1",
             OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",MKL_NUM_THREADS="1",PYTHONIOENCODING="utf-8")
    cmd=[str(args.python.resolve()),"-X","utf8","-B","-m","scripts.g04_joint_stress"]
    def invoke(*parts,**kwargs):
        return subprocess.run(cmd+list(map(str,parts)),cwd=ROOT,check=True,env=env,
                              timeout=min(600,max(.1,remain()-5)),**kwargs)
    index,inputs,keys=sources(args.source,args.control)
    pins=json.loads(invoke("policy",stdout=subprocess.PIPE).stdout)
    spec=dict(inputs=inputs,keys=keys,policy=pins)
    if args.resume:
        require(read(folder/"plan.json")==spec,"Sai lô khôi phục")
    else:
        folder.mkdir(parents=True,exist_ok=False)
        save(folder/"plan.json",spec)
    done=completed(folder,spec)
    for k in (ZERO,*original.schedule()):
        if k in done:
            continue
        if remain()<180 or (folder/"STOP").exists() or shutil.disk_usage(folder).free<3*2**30:
            break
        require(k==ZERO or ZERO in done,"Chưa kiểm tra đối chứng")
        name=case_name(k)
        out=folder/(name+"-"+uuid.uuid4().hex[:10])
        source=index[k].resolve()
        params=[args.parent.resolve(),source,out,*k]
        start=datetime.now(timezone.utc).isoformat()
        begin=monotonic()
        print(start,out.name,flush=True)
        require(digest(source/"metrics.json")==inputs[name]["metrics"],"Sai nguồn chấm")
        with out.with_suffix(".log").open("xb") as log:
            invoke("predict",*params,stdout=log,stderr=subprocess.STDOUT)
            seal=digest(out/"seal.json")
            invoke("score",*params,seal,stdout=log,stderr=subprocess.STDOUT)
        seal,metrics=validate(out,spec,k)
        row=dict(start=start,seconds=monotonic()-begin,exit=0,case=list(k),seal=seal,metrics=metrics)
        save(out/"done.json",row)
        done[k]=row
        print(len(done),name,round(row["seconds"],2),flush=True)
    require(done==completed(folder,spec),"Lô thay đổi trước tổng kết")
    save(folder/("summary-"+uuid.uuid4().hex[:10]+".json"),
         dict(completed=len(done),planned=len(index),release=False))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="action",required=True)
    commands.add_parser("policy")
    for action in ("predict","score"):
        p=commands.add_parser(action)
        for field in ("parent","source","out"):
            p.add_argument(field,type=Path)
        p.add_argument("kind")
        p.add_argument("mm",type=int)
        p.add_argument("seed",type=int)
        if action=="score":
            p.add_argument("pin")
    p=commands.add_parser("sweep")
    for field in ("out","parent","source","control","python","data"):
        p.add_argument("--"+field,type=Path,required=True)
    p.add_argument("--resume",action="store_true")
    p.add_argument("--until",required=True)
    args=parser.parse_args()
    if args.action=="sweep":
        return batches(args)
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]
    if args.action=="policy":
        print(json.dumps(policy(),allow_nan=False))
        return
    k=(args.kind,args.mm,args.seed)
    require(k==ZERO or k in original.schedule(),"Sai lịch")
    if args.action=="predict":
        predict(args.parent,args.source,k,args.out)
    else:
        score(args.parent,args.source,k,args.out,args.pin)


if __name__=="__main__":
    main()
