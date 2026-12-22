"""M13 · Cùng điểm và trục, kiểm thay đổi do cách đặt lưới."""
import argparse
from itertools import combinations
import json
from pathlib import Path

import numpy as np
from packages.shopmap import centered_grid as model
from scripts import shopmap_grid_orientation as base

orient = model.orientation


def compare(left, right):
    shared = orient.metric._match(left,right)
    dz = [abs(left[k]["height"]-v["height"]) for k,v in shared.items()]
    return dict(all=orient.compare(left,right),shelves=orient.compare(orient.shelves(left),orient.shelves(right)),
                maxHeightDeltaM=max(dz,default=None),
                differentSupport=sum(set(left[k]["views"]) != set(v["views"]) for k,v in shared.items()))


def evaluate(rec, scene, cloud, omitted):
    points, labels, src = cloud
    width, depth = scene["width"], scene["depth"]
    cameras = [c["id"] for c in scene["cameras"]]
    excluded = [cameras[i] for i in omitted]
    step = scene["quality"]["grid_m"]
    keep = ~np.isin(src,omitted)
    points, labels, src = points[keep].astype("float64"), labels[keep], src[keep]
    results = {"origin":[], "center":[]}
    for q in range(4):
        xyz,w,h = orient.rotate(points,width,depth,q)
        for mode, items in results.items():
            try:
                objects = model.extract(xyz,labels,src,w,h,step,rec.extract_objects,enabled=mode=="center")
            except ValueError as error:
                if not str(error).startswith(orient.metric._NO_OBJECTS):
                    raise
                objects = []
            if not q and not omitted and mode=="origin" and objects!=scene["objects"]:
                raise ValueError("Khác bản đối chứng toàn góc")
            restored = [dict(v,rect=orient.invert(v["rect"],width,depth,q)) for v in objects]
            items.append(orient.metric._describe(restored,set(cameras)-set(excluded),width,depth))
    report = dict(omitted=excluded, control=compare(results["origin"][0],results["center"][0]))
    for mode,items in results.items():
        report[mode] = dict(sizes=list(map(len,items)),shelves=[len(orient.shelves(r)) for r in items],
                            pairs=[dict(first=i*90,second=j*90,**compare(items[i],items[j]))
                                   for i,j in combinations(range(4),2)])
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--omit",type=int,choices=[1,2,3],default=1)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Cần đường dẫn mới ngoài ShopMap")
    rec, info, scene, cloud = base.verified(args.shopmap)
    results = [evaluate(rec,scene,cloud,())]
    for case in combinations(range(len(scene["cameras"])),args.omit):
        results.append(evaluate(rec,scene,cloud,case))
    report = dict(base.metadata(info,scene),experiment={1:"M13",2:"M14",3:"M15"}[args.omit],
                  centered=base.adapter.sha(model.__file__),test=base.adapter.sha(__file__),
                  omittedPointsOnly=True,results=results)
    with args.out.open("x",encoding="utf-8") as f:
        json.dump(report,f,ensure_ascii=False,indent=2,allow_nan=False)
    for row in results:
        print(row["omitted"],row["origin"]["sizes"],row["center"]["sizes"],row["control"]["shelves"]["kept"])


if __name__ == "__main__":
    main()
