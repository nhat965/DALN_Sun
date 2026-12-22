"""M13 · Cân phần lẻ ở hai đầu lưới của mặt sàn đã dựng. Mặc định tắt."""
from math import isfinite

import numpy as np

from . import grid_orientation as orientation


def padding(length, step):
    if not all(type(x) in (int,float) and isfinite(x) and x>0 and round(x,3)==x
               for x in (length,step)):
        raise ValueError("Cần kích thước dương chính xác tới milimét")
    size, cell = round(length*1000), round(step*1000)
    extra = (-size)%cell
    return extra/2000, (size+extra)/1000


def extract(xyz, labels, sources, width, depth, step, extractor, *, enabled=False):
    """Chỉ trả hộp, không dùng raster mở rộng làm lưới cửa hàng."""
    if enabled is False:
        return extractor(xyz,labels,sources,width,depth,step)[0]
    if enabled is not True:
        raise ValueError("Sai cờ")
    dx, w = padding(width,step)
    dy, h = padding(depth,step)
    if (xyz.shape != (len(sources),3) or xyz.dtype.kind != "f" or labels.shape != sources.shape
            or sources.shape != (len(xyz),) or not np.isfinite(xyz).all()
            or np.any(xyz[:,:2]<0) or np.any(xyz[:,0]>width) or np.any(xyz[:,1]>depth)):
        raise ValueError("Điểm không hợp lệ hoặc vượt vùng quan sát")
    moved = xyz.astype("float64",copy=True)
    moved[:,0] += dx
    moved[:,1] += dy
    items, _, _ = extractor(moved,labels,sources,w,h,step)
    results = []
    for obj in items:
        x,y,r,b = orientation.metric._mm(obj["rect"])
        # Làm tròn đối xứng ra ngoài ở đúng nửa milimét của raster tạm.
        left, top, right, back = (2*x-round(dx*2000),2*y-round(dy*2000),
                                  2*r-round(dx*2000),2*b-round(dy*2000))
        rect = [max(0,left//2)/1000,max(0,top//2)/1000,
                min(width,((right+1)//2)/1000),min(depth,((back+1)//2)/1000)]
        if not (rect[0]<rect[2] and rect[1]<rect[3]):
            raise ValueError("Hộp nằm ngoài khung sau khi bỏ đệm")
        results.append(dict(obj,rect=rect))
    return results
