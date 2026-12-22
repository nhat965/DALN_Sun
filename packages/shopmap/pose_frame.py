"""M18 · Chọn trục từ hình học của tập tâm, độc lập với tên camera."""
import numpy as np

from . import camera_frame as axes


def choose(width, depth, cameras, *, mode="off"):
    if mode=="off":
        return None
    if mode=="named":
        return axes.canonical(width,depth,cameras)
    if mode not in ("ordered","centroid"):
        raise ValueError("Sai chế độ chọn trục")
    if (not all(type(v) in (float,int) and np.isfinite(v) and v>0 and round(v,3)==v for v in (width,depth))
            or len(cameras)<2 or len(set(c["id"] for c in cameras))!=len(cameras)
            or not all(isinstance(c["id"],str) and c["id"] for c in cameras)):
        raise ValueError("Kích thước hoặc camera không hợp lệ")
    locations = np.asarray([c["camera_xyz"] for c in cameras],dtype="float64")
    if locations.shape!=(len(cameras),3) or not np.isfinite(locations).all():
        raise ValueError("Tâm camera không hợp lệ")
    ranks = {}
    for option in axes.ALL:
        w,h = option.size(width,depth)
        coords = option.points(locations,width,depth)
        xy = sorted((round(float(x)*1e6),round(float(y)*1e6)) for x,y,_ in coords)
        if mode=="centroid":
            signature = (sum(x for x,_ in xy), sum(y for _,y in xy))
        else:
            signature = tuple(xy)
        ranks[option] = w,h,signature
    best = min(ranks.values())
    wins = [option for option,score in ranks.items() if score==best]
    return wins[0] if len(wins)==1 else None
