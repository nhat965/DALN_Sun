"""M12 · Kiểm độ nhạy với quy ước trục mặt sàn, không đổi bản dựng."""
from itertools import combinations
from math import isfinite

import numpy as np

from . import object_stability as metric


def rotate(points, width, depth, quarter):
    """Chỉ quay XY trên khung bao, giữ Z, thứ tự và kiểu số của ShopMap."""
    if (type(quarter) is not int or not 0 <= quarter < 4
            or not all(isfinite(t) and t > 0 and t == round(t,3) for t in (width, depth))
            or points.ndim != 2 or points.shape[1] != 3 or points.dtype.kind != "f"
            or not np.isfinite(points).all()):
        raise ValueError("Sai góc quay, tập điểm hoặc khung sàn")
    xyz = points.copy()
    if quarter % 2:
        xyz[:, 0], xyz[:, 1] = points[:, 1], points[:, 0]
        width, depth = depth, width
    if quarter in (1, 2):
        xyz[:, 0] = width - xyz[:, 0]
    if quarter in (2, 3):
        xyz[:, 1] = depth - xyz[:, 1]
    return xyz, width, depth


def invert(rect, width, depth, quarter):
    """Xoay ngược bằng số nguyên milimét danh định, tránh sai số ở biên IoU."""
    x, y, r, b = metric._mm(rect)
    w, h = round(width*1000), round(depth*1000)
    if type(quarter) is not int or not 0 <= quarter < 4:
        raise ValueError("Sai góc")
    result = ((x,y,r,b), (y,h-r,b,h-x), (w-r,h-b,w-x,h-y), (w-b,x,w-y,r))[quarter]
    if not (0 <= result[0] < result[2] <= w and 0 <= result[1] < result[3] <= h):
        raise ValueError("Hộp nằm ngoài phạm vi")
    return [v/1000 for v in result]


def compare(before, after):
    matched = metric._match(before,after)
    summary = metric._metrics([matched.get(k) for k in before])
    summary.update(added=len(after)-len(matched),
                   **metric._footprint(list(before.values()),list(after.values())))
    return summary


def variants(scene, cloud, extractor):
    points, labels, sources = cloud
    width, depth = scene["width"], scene["depth"]
    cameras = [c["id"] for c in scene["cameras"]]
    step = scene["quality"]["grid_m"]
    if (not cameras or cameras != [f"C{i+1}" for i in range(len(cameras))]
            or not isfinite(step) or step <= 0 or labels.shape != sources.shape
            or sources.shape != (len(points),) or sources.dtype.kind not in "iu"
            or not np.array_equal(np.unique(sources),np.arange(len(cameras)))):
        raise ValueError("Sai nguồn hoặc lưới")
    items = []
    for q in range(4):
        xyz, w, h = rotate(points,width,depth,q)
        objects, _, _ = extractor(xyz,labels,sources,w,h,step)
        if q == 0 and objects != scene["objects"]:
            raise ValueError("Lệch bản đủ góc")
        restored = [dict(o,rect=invert(o["rect"],width,depth,q)) for o in objects]
        items.append(metric._describe(restored,set(cameras),width,depth))
    return items


def shelves(objects):
    return {k:v for k,v in objects.items() if v["kind"] in metric.SHELVES}


def audit(scene, cloud, extractor, *, enabled=False):
    if enabled is False:
        return None
    if enabled is not True:
        raise ValueError("Cờ kiểm thử không hợp lệ")
    items = variants(scene,cloud,extractor)
    pairs = [dict(first=i*90,second=j*90,all=compare(items[i],items[j]),
                  shelves=compare(shelves(items[i]),shelves(items[j])))
             for i,j in combinations(range(4),2)]
    return dict(pairs=pairs, degrees=[0,90,180,270], sizes=[len(row) for row in items],
                shelfSizes=[len(shelves(row)) for row in items],
                shelves=[list(shelves(row).values()) for row in items])
