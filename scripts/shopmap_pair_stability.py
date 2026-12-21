"""M09 · Cảnh báo kệ cần xem lại, đánh giá nội bộ bằng cách bỏ từng cặp nguồn."""
import argparse
from itertools import combinations
import json
import os
from pathlib import Path
import sys

if __name__=="__main__":
    for key in ("OPENBLAS_NUM_THREADS","OMP_NUM_THREADS","MKL_NUM_THREADS","BLIS_NUM_THREADS"):
        os.environ[key]="1"
    sys.dont_write_bytecode=True

import numpy as np
from packages.shopmap import object_stability as layer
from scripts import shopmap_floor_audit as adapter


def classify(objects, matches, flags):
    out = dict(flagLost=0,flagKept=0,clearLost=0,clearKept=0)
    for obj in objects:
        key=obj["id"]
        out[("flag" if key in flags else "clear")+("Kept" if key in matches else "Lost")] += 1
    return out


def evaluate(scene,cloud,extract,*,enabled=False):
    if enabled is False:
        return None
    if enabled is not True or len(scene["cameras"])<3:
        raise ValueError("Cần tối thiểu ba góc để thử bỏ hai")
    single=layer.evaluate(scene,cloud,extract,enabled=True)
    cameras=[c["id"] for c in scene["cameras"]]
    objects={o["id"]:o for o in single["objects"]}
    warnings={"single":[k for k,o in objects.items() if o["viewCount"]==1],
              "unstable":[k for k,o in objects.items() if o["reproducedFolds"]<len(cameras)]}
    xyz,labels,sources=cloud
    w,h,step=scene["width"],scene["depth"],scene["quality"]["grid_m"]
    trials=[]
    for a,b in combinations(range(len(cameras)),2):
        keep=(sources!=a)&(sources!=b)
        excluded=[cameras[a],cameras[b]]
        try:
            rows,_,_=extract(xyz[keep],labels[keep],sources[keep],w,h,step)
        except ValueError as exc:
            if not str(exc).startswith(layer._NO_OBJECTS):
                raise
            rows=[]
        remaining=layer._describe(rows,set(cameras)-set(excluded),w,h)
        matches=layer._match(objects,remaining)
        trial=dict(omitted=excluded,pointCount=int(np.count_nonzero(keep)))
        for group,subset in (("all",False),("shelves",True)):
            def select(data):
                return [o for o in data.values() if not subset or o["kind"] in layer.SHELVES]
            orig,reduced=select(objects),select(remaining)
            retained=[o["id"] for o in orig if o["id"] in matches]
            trial[group]=dict(kept=len(retained),lost=len(orig)-len(retained),
                              added=len(reduced)-len(retained),keptIds=retained,
                              **layer._footprint(orig,reduced),
                              **{name:classify(orig,matches,keys) for name,keys in warnings.items()})
        trials.append(trial)
    return dict(sourceCount=len(cameras),warnings=warnings,folds=trials,
                shelfIds=[k for k,o in objects.items() if o["kind"] in layer.SHELVES])


def audit(root):
    rec,info,views,raw=adapter.load_site(root)
    scene,_,cloud=rec.reconstruct(raw,views,info["heightMedian"])
    source="Site03/Crop/VGGT-Height/scene.json"
    original=json.loads((Path(root)/source).read_bytes())
    adapter.require(all(scene[k]==original[k] for k in ("objects","width","depth","quality"))
                    and [v["id"] for v in views]==[c["id"] for c in original["cameras"]],
                    "Bản dựng gốc đã thay đổi")
    values=evaluate(scene,cloud,rec.extract_objects,enabled=True)
    return dict(study="M09",site="Site03",mapVersion=adapter.PINS[source],inputs=adapter.PINS,
                status="MAP_ONLY",physicalSyncVerified=False,scaleVerified=False,physicalAccuracy=None,
                input="reconstructed",fixedFloor=True,independent=False,release=False,
                driver=adapter.sha(__file__),module=adapter.sha(layer.__file__),
                adapter=adapter.sha(adapter.__file__),results=values)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    if args.out.resolve().is_relative_to(args.root.resolve()):
        parser.error("Chọn nơi lưu ngoài thư mục ShopMap")
    report=audit(args.root)
    data=json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)
    with args.out.open("x",encoding="utf-8") as f:
        f.write(data)
    print("MAP_ONLY",len(report["results"]["folds"]),adapter.sha(args.out))
