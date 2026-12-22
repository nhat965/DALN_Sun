"""M19 · Kệ synthetic đã biết và độ bền hướng nội bộ khi tâm có biên sai số."""
import argparse
from collections import Counter
from itertools import combinations
import json
from pathlib import Path

import numpy as np

from packages.shopmap import bounded_frame as model
from packages.shopmap import object_stability as compare
from scripts import shopmap_grid_orientation as base


def bounded(w,h,cameras):
    stats = {}
    for mm in (1,10,100):
        cap = mm*.001
        counts = Counter()
        for k in range(4):
            for removed in combinations(range(len(cameras)),k):
                subset = [cam for i,cam in enumerate(cameras) if i not in removed]
                ref = model.choose(w,h,subset,bound=cap)
                counts["referenceTrials"] += 1
                counts["referenceAbstentions"] += int(ref is None)
                points = np.array([cam["camera_xyz"] for cam in subset])
                for seed in range(32,96):
                    noise = np.random.default_rng(seed).uniform(-cap,cap,size=(len(points),2))
                    moved = points.copy()
                    moved[:,:2] += noise
                    inputs = [dict(c,camera_xyz=v.tolist()) for c,v in zip(subset,moved,strict=True)]
                    current = model.choose(w,h,inputs,bound=cap)
                    counts["trials"] += 1
                    counts["noisyAbstentions"] += int(current is None)
                    counts["comparable"] += int(current is not None and ref is not None)
                    counts["flipped"] += int(current is not None and ref is not None and current!=ref)
        stats[str(mm)] = counts
    return stats


def synthetic(extractor):
    result = []
    for n in (2,4,7):
        for w,h in ((3.,5.),(7.,4.),(6.,6.),(6.,6.01)):
            centers = np.array([[w*(.1+.04*i),h*(.12+.01*i),2.5] for i in range(n)])
            rect = [.6,.7,1.6,1.3]
            points = np.array([(x,y,1.2) for x in np.linspace(rect[0],rect[2],51)
                               for y in np.linspace(rect[1],rect[3],41)])
            labels = np.full(len(points),10)
            source = np.arange(len(points))%n
            for step in (.05,.07,.10):
                predicted = []
                for angle in model.pose_frame.axes.ALL:
                    a,b = angle.size(w,h)
                    cameras = [dict(id=f"view{i}",camera_xyz=p.tolist()) for i,p in
                               enumerate(angle.points(centers,w,h))]
                    cloud = angle.points(points,w,h),labels,source
                    items = model.extract(cloud,a,b,step,cameras,extractor,bound=.01,enabled=True)
                    if items is not None:
                        predicted.append([dict(v,rect=angle.inverse().box(v["rect"],a,b)) for v in items])
                if predicted and (len(predicted)!=8 or not all(v==predicted[0] for v in predicted)):
                    raise ValueError("Lệch kết quả theo hướng")
                if bool(predicted) != (abs(w-h)>.020002):
                    raise ValueError("Chưa từ chối đúng trường hợp gần vuông")
                if predicted:
                    if len(predicted[0])!=1 or predicted[0][0]["kind"]!="shelf":
                        raise ValueError("Thiếu hoặc sai hộp kệ")
                    iou = compare._footprint([dict(rect=rect)],predicted[0])["footprintIoU"]
                else:
                    iou = None
                result.append(dict(width=w,depth=h,cameras=n,grid=step,accepted=len(predicted),
                                   orientations=8,footprintIoU=iou))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Chọn tệp mới ngoài ShopMap")
    rec, info, scene, _ = base.verified(args.shopmap)
    generated = synthetic(rec.extract_objects)
    stats = bounded(scene["width"],scene["depth"],scene["cameras"])
    if any(v["flipped"] or not v["comparable"] for v in stats.values()):
        raise ValueError("Lệch trục trong biên")
    body = dict(base.metadata(info,scene),experiment="M19",intervention="synthetic",noise="uniform_xy",
                seeds=[32,96],synthetic=generated,perturbed=stats,script=base.adapter.sha(__file__),
                pose=base.adapter.sha(model.pose_frame.__file__),bounds=base.adapter.sha(model.__file__))
    with args.out.open("x",encoding="utf-8") as stream:
        json.dump(body,stream,indent=2,ensure_ascii=False,allow_nan=False)
    print(stats)
    print("synthetic",sorted({v["footprintIoU"] for v in generated if v["footprintIoU"] is not None}))


if __name__ == "__main__":
    main()
