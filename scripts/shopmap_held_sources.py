"""M11 · Khóa cảnh báo trước khi tái trích vật thể, chỉ trên một bản dựng."""
import argparse
from collections import Counter
from itertools import combinations
import json
import os
from pathlib import Path
import sys

if __name__=="__main__":
    sys.dont_write_bytecode=True
    for name in ("OPENBLAS_NUM_THREADS","OMP_NUM_THREADS","MKL_NUM_THREADS","BLIS_NUM_THREADS"):
        os.environ[name]="1"

import numpy as np
from packages.shopmap import object_stability as objects, source_warnings
from scripts import shopmap_floor_audit as adapter
from scripts.shopmap_pair_stability import classify
from scripts.g04_restart_sweep import digest, read, save

METHODS=("single","unstable","source","all_support")


def plan(payload,pin,count):
    from hashlib import sha256
    if sha256(payload).hexdigest()!=pin:
        raise ValueError("Sai dấu nguồn")
    doc=json.loads(payload)
    data=doc["results"]
    cameras=[r["omittedCamera"] for r in data["leaveOneOut"]]
    if type(count) is not int or not 0<count<len(cameras):
        raise ValueError("Số góc bỏ không hợp lệ")
    index=[]
    single=[o["id"] for o in data["objects"] if o["viewCount"]==1]
    unstable=[o["id"] for o in data["objects"] if o["reproducedFolds"]<len(cameras)]
    for absent in combinations(cameras,count):
        flags=dict(single=single,unstable=unstable)
        for method in METHODS[2:]:
            info=source_warnings.review(payload,pin,doc["site"],doc["frameId"].removeprefix("shopmap:"),
                    doc["sceneCalibration"],absent,enabled=True,mode=method)
            flags[method]=[o["objectId"] for o in info["forReview"]]
        index.append(dict(omitted=list(absent),flags=flags))
    return dict(study="M11",site=doc["site"],frameId=doc["frameId"],release=False,
                input="reconstructed",independent=False,physicalAccuracy=None,status="MAP_ONLY",
                source=pin,cameras=cameras,omit=count,index=index,driver=digest(Path(__file__)),
                method=digest(Path(source_warnings.__file__)),matching=digest(Path(objects.__file__)),
                classifier=digest(Path(__file__).with_name("shopmap_pair_stability.py")))


def score(root,prediction,pin,source):
    if digest(prediction)!=pin:
        raise ValueError("Sai niêm phong dự đoán")
    doc=read(prediction)
    if plan(source.read_bytes(),doc["source"],doc["omit"])!=doc:
        raise ValueError("Khác kế hoạch")
    m08=read(source)
    rec,info,views,raw=adapter.load_site(root)
    if (doc["site"]!="Site03" or doc["cameras"]!=[c["id"] for c in views] or
            m08["inputs"]!=adapter.PINS or m08["sceneCalibration"]!=info["sceneCalibration"]
            or m08["module"]!=doc["matching"] or m08["adapter"]!=digest(Path(adapter.__file__))):
        raise ValueError("Khác bản dựng hoặc bộ ghép")
    scene,_,(xyz,labels,sources)=rec.reconstruct(raw,views,info["heightMedian"])
    w,h,step=scene["width"],scene["depth"],scene["quality"]["grid_m"]
    original=objects._describe(scene["objects"],set(doc["cameras"]),w,h)
    if any(original[o["id"]]!= {k:o[k] for k in original[o["id"]]} for o in m08["results"]["objects"]):
        raise ValueError("Không khớp đối chứng")
    groups=("all","shelves")
    totals={g:{method:Counter() for method in METHODS} for g in groups}
    folds=[]
    for item in doc["index"]:
        absent=item["omitted"]
        keep=~np.isin(sources,[doc["cameras"].index(c) for c in absent])
        try:
            result,_,_=rec.extract_objects(xyz[keep],labels[keep],sources[keep],w,h,step)
        except ValueError as exc:
            if not str(exc).startswith(objects._NO_OBJECTS):
                raise
            result=[]
        held=objects._describe(result,set(doc["cameras"])-set(absent),w,h)
        matches=objects._match(original,held)
        fold=dict(omitted=absent)
        for g in groups:
            def subset(data):
                return [o for o in data.values() if g=="all" or o["kind"] in objects.SHELVES]
            before,after=subset(original),subset(held)
            kept=sum(o["id"] in matches for o in before)
            fold[g]=dict(kept=kept,lost=len(before)-kept,added=len(after)-kept,
                         **objects._footprint(before,after))
            for mode,ids in item["flags"].items():
                row=classify(before,matches,ids)
                totals[g][mode].update(row)
                fold[g][mode]=row
        folds.append(fold)
    if digest(prediction)!=pin or digest(source)!=doc["source"] or digest(Path(__file__))!=doc["driver"]:
        raise ValueError("Đổi nguồn trong khi chạy")
    return dict(study="M11",seal=pin,results=totals,folds=folds,release=False,independent=False,
                status="MAP_ONLY",physicalAccuracy=None,source=doc["source"],frameId=doc["frameId"])


def main():
    p=argparse.ArgumentParser(description=__doc__)
    modes=p.add_subparsers(dest="command",required=True)
    first=modes.add_parser("predict")
    first.add_argument("source",type=Path)
    first.add_argument("pin")
    first.add_argument("out",type=Path)
    first.add_argument("--omit",type=int,required=True)
    second=modes.add_parser("score")
    second.add_argument("root",type=Path)
    second.add_argument("source",type=Path)
    second.add_argument("prediction",type=Path)
    second.add_argument("pin")
    second.add_argument("out",type=Path)
    args=p.parse_args()
    if args.command=="predict":
        doc=plan(args.source.read_bytes(),args.pin,args.omit)
    else:
        doc=score(args.root,args.prediction,args.pin,args.source)
    save(args.out,doc)
    print(digest(args.out),len(doc.get("index",doc.get("folds",[]))))


if __name__=="__main__":
    main()
