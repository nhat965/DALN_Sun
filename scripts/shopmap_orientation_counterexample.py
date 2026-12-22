"""M16 · Phản ví dụ synthetic, kiểm với hàm trích vật đã ghim."""
import argparse
import json
from pathlib import Path
import sys

import numpy as np

from packages.shopmap import centered_grid
from scripts import shopmap_floor_audit as adapter


def verified(root):
    src = root.resolve()/"ShopMap-Source"
    for name in ("shopmap/__init__.py","shopmap/reconstruct.py"):
        adapter.require(adapter.sha(src/name) == adapter.PINS["ShopMap-Source/"+name],"Mã đã thay đổi")
    sys.path.insert(0,str(src))
    try:
        from shopmap import reconstruct
    finally:
        sys.path.pop(0)
    adapter.require(Path(reconstruct.__file__).resolve()==src/"shopmap/reconstruct.py","Nạp nhầm nguồn")
    return reconstruct.extract_objects


def examples():
    for shift in (-1,0,1):
        edge = np.array([(x, .315+.07*i, 1.2) for i in range(20) for x in (.71875,.75+1e-6*shift)])
        yield f"edge_{shift}", edge
    # Lưới 21 × 29 điểm giữ phân vị 2–98 đúng tại biên.
    coords = [(x,y,1.2) for x in np.linspace(.35,1.15,21) for y in np.linspace(.35,1.75,29)]
    yield "area", np.repeat(np.array(coords),5,axis=0)


def count(extractor):
    results = {}
    for name, points in examples():
        labels = np.full(len(points),10)
        sources = np.arange(len(points))%2
        row = {}
        for mode in ("origin","center"):
            sizes = []
            for q in range(4):
                xyz,w,h = centered_grid.orientation.rotate(points,1.5,2.1,q)
                try:
                    boxes = centered_grid.extract(xyz,labels,sources,w,h,.07,extractor,
                                                  enabled=mode=="center")
                except ValueError as err:
                    if not str(err).startswith(centered_grid.orientation.metric._NO_OBJECTS):
                        raise
                    boxes = []
                sizes.append(len(boxes))
            row[mode] = sizes
        results[name] = row
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve().is_relative_to(args.shopmap.resolve()):
        parser.error("Cần đường dẫn mới ngoài ShopMap")
    result = count(verified(args.shopmap))
    body = dict(experiment="M16", input="synthetic", release=False, scaleVerified=False,
                code=adapter.sha(__file__),model=adapter.sha(centered_grid.__file__),
                extractor=adapter.PINS["ShopMap-Source/shopmap/reconstruct.py"],results=result)
    with args.out.open("x",encoding="utf-8") as f:
        json.dump(body,f,ensure_ascii=False,indent=2)
    print(result)


if __name__ == "__main__":
    main()
