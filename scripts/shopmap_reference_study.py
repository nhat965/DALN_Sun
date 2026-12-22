"""M21 · Đối chiếu việc rút nguồn trong cùng phiên bản sàn và hiệu chuẩn."""
import argparse
from collections import Counter
from itertools import combinations
import json
from pathlib import Path

import numpy as np

from packages.shopmap import reference_frame as trial
from scripts import shopmap_pose_study as base


def study(rec, scene, cloud, scope, bound):
    w,h = scene["width"],scene["depth"]
    step = scene["quality"]["grid_m"]
    cameras = scene["cameras"]
    reference = trial.freeze(scope,w,h,step,cameras,bound=bound)
    orientation = trial.model.choose(w,h,cameras,bound=bound)
    if reference is None or orientation is None:
        raise ValueError("Không có trục tham chiếu")
    xyz,labels,src = cloud
    n = len(cameras)
    rows, counts = [], Counter()
    for k in range(4):
        for dropped in combinations(range(n),k):
            keep = ~np.isin(src,dropped)
            selected = [i for i in range(n) if i not in dropped]
            active = [cameras[i] for i in selected]
            # Lần 1 dùng chỉ số gốc. Lần 2 dùng thứ tự đảo và không truyền các tâm bị loại.
            original = xyz[keep],labels[keep],src[keep]
            oracle = base.extract(original,cameras,w,h,step,orientation,rec.extract_objects)
            packed = xyz[keep],labels[keep],len(selected)-1-np.searchsorted(selected,src[keep])
            visible = {c["id"] for c in active}
            try:
                got = trial.extract(reference,scope,active[::-1],packed,rec.extract_objects,enabled=True)
            except ValueError as exc:
                if not str(exc).startswith(base.metrics._NO_OBJECTS):
                    raise
                got = []
            observed = base.metrics._describe(got,visible,w,h)
            if oracle!=observed:
                raise ValueError("Khác trích xuất khi rút nguồn")
            current = trial.model.choose(w,h,active,bound=bound)
            changed = current is not None and current!=orientation
            lost = current is None
            different = None
            if not lost:
                updated = base.extract(packed,active[::-1],w,h,step,current,rec.extract_objects)
                # Đối chiếu hình học, tên nguồn được so theo tập do đã đảo thứ tự.
                def normalized(data):
                    return {i:dict(o,views=sorted(o["views"])) for i,o in data.items()}
                different = normalized(updated)!=normalized(oracle)
            rows.append(dict(removed=[cameras[i]["id"] for i in dropped],rejected=lost,
                        changed=changed,different=different,verified=True,objects=len(observed),
                        shelves=len(base.driver.model.shelves(observed))))
            counts.update(dict(trials=1,rejected=int(lost),changed=int(changed),
                               different=int(bool(different)),verified=1))
    return dict(folds=rows,totals=counts)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("shopmap",type=Path)
    p.add_argument("out",type=Path)
    args = p.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        p.error("Cần tệp mới ở ngoài thư mục ShopMap")
    driver = base.driver
    rec,info,scene,cloud = driver.verified(args.shopmap)
    metadata = driver.metadata(info,scene)
    scope = metadata["site"],metadata["frameId"],metadata["sceneCalibration"]
    result = study(rec,scene,cloud,scope,.01)
    files = [__file__,trial.__file__,trial.model.__file__,trial.model.pose_frame.__file__,
             trial.model.pose_frame.axes.__file__,base.__file__]
    out = dict(metadata,experiment="M21",intervention="synthetic",bound=.01,results=result,
               scripts={Path(f).name:driver.adapter.sha(f) for f in files})
    with args.out.open("x",encoding="utf-8") as dest:
        json.dump(out,dest,ensure_ascii=False,indent=2,allow_nan=False)
    print(result["totals"])


if __name__=="__main__":
    main()
