"""M17 · So tất cả tám cách đổi trục trong cùng hệ camera, không chỉnh cảnh."""
import argparse
from itertools import combinations
import json
from pathlib import Path

import numpy as np

from packages.shopmap import camera_frame as module
from packages.shopmap import object_stability as metrics
from scripts import shopmap_grid_orientation as base
from scripts import shopmap_orientation_counterexample as examples


def run(cloud, width, depth, step, cameras, extractor, enabled):
    xyz, labels, sources = cloud
    centers = np.array([cam["camera_xyz"] for cam in cameras])
    results = []
    for axes in module.ALL:
        w,h = axes.size(width,depth)
        pts = axes.points(xyz,width,depth)
        adjusted = [dict(cam,camera_xyz=position.tolist()) for cam,position in
                    zip(cameras,axes.points(centers,width,depth),strict=True)]
        try:
            items = module.extract((pts,labels,sources),w,h,step,adjusted,extractor,enabled=enabled)
        except ValueError as exc:
            if not str(exc).startswith(metrics._NO_OBJECTS):
                raise
            items = []
        restored = [dict(v,rect=axes.inverse().box(v["rect"],w,h)) for v in items]
        results.append(restored)
    return results


def synthetic(extractor):
    cameras = [dict(id="a",camera_xyz=[.12,.22,2.6]),dict(id="b",camera_xyz=[1.6,1.95,2.5])]
    report = {}
    for key, points in examples.examples():
        cloud = (points,np.full(len(points),10),np.arange(len(points))%2)
        report[key] = {}
        for name,enabled in (("origin",False),("canonical",True)):
            objects = run(cloud,1.5,2.1,.07,cameras,extractor,enabled)
            report[key][name] = dict(sizes=list(map(len,objects)),equal=all(row==objects[0] for row in objects))
    return report


def evaluate(rec, scene, cloud, omitted):
    xyz, labels, src = cloud
    valid = ~np.isin(src,omitted)
    selected = (xyz[valid],labels[valid],src[valid])
    width, depth = scene["width"],scene["depth"]
    cameras = scene["cameras"]
    available = {cam["id"] for i,cam in enumerate(cameras) if i not in omitted}
    def describe(row):
        return metrics._describe(row,available,width,depth)
    def outcomes(enabled):
        return run(selected,width,depth,scene["quality"]["grid_m"],cameras,rec.extract_objects,enabled)
    original, corrected = outcomes(False), outcomes(True)
    if not omitted:
        base.adapter.require(original[0]==scene["objects"],"Sai đối chứng")
    report = dict(omitted=[cameras[i]["id"] for i in omitted])
    for name, batch in (("origin",original),("canonical",corrected)):
        shelf = []
        all_items = []
        sets = [describe(row) for row in batch]
        for left,right in combinations(sets,2):
            all_items.append(base.model.compare(left,right))
            shelf.append(base.model.compare(base.model.shelves(left),base.model.shelves(right)))
        def summarize(group):
            valid = [r["footprintIoU"] for r in group if r["footprintIoU"] is not None]
            return dict(minIoU=min(valid,default=None),pairs=len(group),valid=len(valid),
                        missing=sum(r["lost"] for r in group),added=sum(r["added"] for r in group),
                        maxShiftM=max((r["maxCenterShiftM"] or 0) for r in group))
        report[name] = dict(sizes=list(map(len,batch)),all=summarize(all_items),shelves=summarize(shelf),
                            differentPairs=sum(a!=b for a,b in combinations(batch,2)))
    before,after = describe(original[0]),describe(corrected[0])
    report["control"] = dict(all=base.model.compare(before,after),
                             shelves=base.model.compare(base.model.shelves(before),base.model.shelves(after)))
    if not omitted:
        report["boxes"] = dict(origin=original[0],canonical=corrected[0])
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Cần tệp mới ngoài ShopMap")
    fake = synthetic(examples.verified(args.shopmap))
    print("synthetic",fake,flush=True)
    if not all(v["canonical"]["equal"] for v in fake.values()) or any(fake["area"]["canonical"]["sizes"]):
        raise ValueError("Chưa qua kiểm tra phản ví dụ")
    rec, info, scene, cloud = base.verified(args.shopmap)
    output = []
    n = len(scene["cameras"])
    for count in range(4):
        for omitted in combinations(range(n),count):
            row = evaluate(rec,scene,cloud,omitted)
            output.append(row)
            print(row["omitted"],row["origin"]["sizes"],row["canonical"]["sizes"],
                  row["canonical"]["differentPairs"],flush=True)
    report = dict(base.metadata(info,scene),experiment="M17",examples=base.adapter.sha(examples.__file__),
                  canonical=base.adapter.sha(module.__file__),test=base.adapter.sha(__file__),
                  omittedPointsOnly=True,synthetic=fake,results=output)
    with args.out.open("x",encoding="utf-8") as f:
        json.dump(report,f,ensure_ascii=False,indent=2,allow_nan=False)


if __name__ == "__main__":
    main()
