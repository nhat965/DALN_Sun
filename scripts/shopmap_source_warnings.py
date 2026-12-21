"""M10 · Kiểm tra ma trận phụ thuộc nguồn trên các cặp đã quan sát M09."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

from packages.shopmap import source_warnings


def evaluate(payload, pin, comparison, pair_pin):
    if sha256(payload).hexdigest()!=pin or sha256(comparison).hexdigest()!=pair_pin:
        raise ValueError("Sai bản đo")
    one,two=json.loads(payload),json.loads(comparison)
    version=two["mapVersion"]
    if (two["study"]!="M09" or two["status"]!="MAP_ONLY" or two["release"] is not False
            or one["site"]!=two["site"] or one["inputs"]!=two["inputs"]
            or one["module"]!=two["module"] or two["fixedFloor"] is not True):
        raise ValueError("Không cùng bản dựng")
    keys={o["id"] for o in one["results"]["objects"]}
    shelves=set(two["results"]["shelfIds"])
    if shelves!={o["id"] for o in one["results"]["objects"] if o["kind"] in one["protocol"]["shelfKinds"]}:
        raise ValueError("Sai nhóm kệ")
    observations=one["results"]["objects"]
    base={"single":{o["id"] for o in observations if len(o["views"])==1},
          "unstable":{o["id"] for o in observations if None in o["byOmittedCamera"].values()}}
    if (len(shelves)!=len(two["results"]["shelfIds"])
            or any(o["viewCount"]!=len(o["views"]) or
                   o["reproducedFolds"]!=sum(r is not None for r in o["byOmittedCamera"].values())
                   for o in observations)):
        raise ValueError("Sai số lần tái hiện hoặc trùng kệ")
    folds=set()
    totals={group:{name:Counter(flagLost=0,flagKept=0,clearLost=0,clearKept=0)
                   for name in ("single","unstable","source","all_support")}
            for group in ("all","shelves")}
    for fold in two["results"]["folds"]:
        absent=fold["omitted"]
        pair=frozenset(absent)
        if len(pair)!=2 or pair in folds:
            raise ValueError("Cặp lặp hoặc thiếu")
        folds.add(pair)
        predictions={}
        for method in ("source","all_support"):
            report=source_warnings.review(payload,pin,one["site"],version,one["sceneCalibration"],
                                          absent,enabled=True,mode=method)
            predictions[method]={o["objectId"] for o in report["forReview"]}
        for name,group in (("all",keys),("shelves",shelves)):
            row=fold[name]
            retained=set(row["keptIds"])
            if (not retained<=group or len(retained)!=len(row["keptIds"])
                    or row["kept"]!=len(retained) or row["lost"]!=len(group-retained)
                    or name=="shelves" and retained!=shelves.intersection(fold["all"]["keptIds"])):
                raise ValueError("Sai mẫu số")
            for mode,ids in base.items():
                check=dict(flagLost=len((group-retained)&ids),flagKept=len(retained&ids),
                           clearLost=len(group-retained-ids),clearKept=len(retained-ids))
                if check!=row[mode]:
                    raise ValueError("Sai bộ đếm đối chứng")
                totals[name][mode].update(check)
            for mode,flags in predictions.items():
                for key in group:
                    field=("flag" if key in flags else "clear")+("Kept" if key in retained else "Lost")
                    totals[name][mode][field]+=1
    n=one["results"]["cameraCount"]
    if len(folds)!=n*(n-1)//2:
        raise ValueError("Thiếu cặp")
    return dict(study="M10",site=one["site"],frameId=one["frameId"],status="MAP_ONLY",
                input="reconstructed",independent=False,release=False,physicalAccuracy=None,
                driver=sha256(Path(__file__).read_bytes()).hexdigest(),
                module=sha256(Path(source_warnings.__file__).read_bytes()).hexdigest(),
                source=pin,comparison=pair_pin,results=totals)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("one",type=Path)
    p.add_argument("pin")
    p.add_argument("two",type=Path)
    p.add_argument("pair_pin")
    p.add_argument("out",type=Path)
    args=p.parse_args()
    result=evaluate(args.one.read_bytes(),args.pin,args.two.read_bytes(),args.pair_pin)
    with args.out.open("x",encoding="utf-8") as f:
        json.dump(result,f,indent=2,ensure_ascii=False,allow_nan=False)
    print(json.dumps(result["results"],ensure_ascii=False))
