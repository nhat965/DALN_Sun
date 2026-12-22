"""M18 · Đổi tên camera, bỏ đồng thời tâm và nguồn điểm, nhiễu tâm."""
import argparse
from collections import Counter
from itertools import combinations, permutations
import json
from pathlib import Path
import numpy as np

from packages.shopmap import pose_frame as method
from scripts import shopmap_grid_orientation as driver
from packages.shopmap import object_stability as metrics

MODES = ("named","ordered","centroid")
LEVELS = (1,10,100)


def choices(w,h,cameras,reference):
    labels = [c["id"] for c in cameras]
    counts = {m:Counter() for m in MODES}
    for names in permutations(labels):
        renamed = [dict(cam,id=name) for cam,name in zip(cameras,names,strict=True)]
        for mode in MODES:
            counts[mode]["trials"] += 1
            option = method.choose(w,h,renamed,mode=mode)
            counts[mode]["changed"] += int(option!=reference[mode])
            counts[mode]["rejected"] += int(option is None)
    return counts


def source_names(views, cameras):
    # ShopMap gán C1..Cn theo thứ tự raster còn lại, không theo tên camera ban đầu.
    mapping = {f"C{i+1}":cam["id"] for i,cam in enumerate(cameras)}
    if not views or not set(views)<=mapping.keys() or len(set(views))!=len(views):
        raise ValueError("Nguồn ngoài tập camera")
    return [mapping[name] for name in views]


def extract(cloud, cameras, w,h,step,option,extractor):
    xyz,labels,src = cloud
    pts = option.points(xyz,w,h)
    pts[:,:2] = np.round(pts[:,:2],6)
    a,b = option.size(w,h)
    try:
        items = extractor(pts,labels,src,a,b,step)[0]
    except ValueError as exc:
        if not str(exc).startswith(metrics._NO_OBJECTS):
            raise
        items = []
    result = [dict(v,rect=option.inverse().box(v["rect"],a,b),views=source_names(v["views"],cameras))
              for v in items]
    return metrics._describe(result,{c["id"] for c in cameras},w,h)


def trial(rec,scene,cloud):
    w,h = scene["width"],scene["depth"]
    step = scene["quality"]["grid_m"]
    cameras = scene["cameras"]
    xyz,labels,src = cloud
    reference = {mode:method.choose(w,h,cameras,mode=mode) for mode in MODES}
    if any(v is None for v in reference.values()):
        raise ValueError("Không có hướng gốc duy nhất")
    n = len(cameras)
    renaming = choices(w,h,cameras,reference)
    counts = {m:{str(mm):Counter() for mm in LEVELS} for m in MODES}
    rows = []
    for count in range(4):
        for omitted in combinations(range(n),count):
            mask = ~np.isin(src,omitted)
            selected = [i for i in range(n) if i not in omitted]
            cams = [cameras[i] for i in selected]
            indices = np.searchsorted(selected,src[mask])
            if not np.array_equal(np.asarray(selected)[indices],src[mask]):
                raise ValueError("Sai chỉ số nguồn sau khi bỏ camera")
            current = xyz[mask],labels[mask],indices
            row = dict(omitted=[cameras[i]["id"] for i in omitted],results={})
            cached = {}
            def boxes(orientation):
                if orientation not in cached:
                    cached[orientation] = extract(current,cams,w,h,step,orientation,rec.extract_objects)
                return cached[orientation]
            values = {m:method.choose(w,h,cams,mode=m) for m in MODES}
            for mode,v in values.items():
                if v is None:
                    row["results"][mode] = dict(rejected=True)
                    continue
                old, new = boxes(reference[mode]), boxes(v)
                row["results"][mode] = dict(changed=v!=reference[mode],rejected=False,different=old!=new,
                        all=driver.model.compare(old,new),
                        shelves=driver.model.compare(driver.model.shelves(old),driver.model.shelves(new)))
            centers = np.asarray([c["camera_xyz"] for c in cams],dtype="float64")
            for seed in range(32):
                noise = np.random.default_rng(seed).standard_normal((n,2))[selected]
                for mm in LEVELS:
                    moved = centers.copy()
                    moved[:,:2] += noise*(mm*.001)
                    noisy = [dict(c,camera_xyz=pos.tolist()) for c,pos in zip(cams,moved,strict=True)]
                    for mode,v in values.items():
                        orientation = method.choose(w,h,noisy,mode=mode)
                        target = counts[mode][str(mm)]
                        target["trials"] += 1
                        target["changed"] += int(orientation!=v)
                        target["rejected"] += int(orientation is None)
            rows.append(row)
    return dict(renaming=renaming,noise=counts,folds=rows,
                reference={k:method.axes.ALL.index(v) for k,v in reference.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Cần tệp mới ngoài ShopMap")
    rec,info,scene,cloud = driver.verified(args.shopmap)
    result = trial(rec,scene,cloud)
    body = dict(driver.metadata(info,scene),experiment="M18",intervention="synthetic",
                cameraFrame=driver.adapter.sha(method.axes.__file__),pose=driver.adapter.sha(method.__file__),
                script=driver.adapter.sha(__file__),results=result)
    with args.out.open("x",encoding="utf-8") as stream:
        json.dump(body,stream,indent=2,ensure_ascii=False,allow_nan=False)
    print(result["renaming"],result["noise"])


if __name__ == "__main__":
    main()
