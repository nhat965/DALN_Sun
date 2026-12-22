"""M19 · Chuẩn hóa XY ngoại tuyến có quyền từ chối. Không đổi sàn đã xuất."""
from math import fsum, isfinite

import numpy as np

from . import pose_frame
from .camera_frame import Axes


def choose(width, depth, cameras, *, bound=None):
    """bound là giới hạn sai số từng tọa độ XY của các tâm trên cùng một sàn."""
    if bound is None:
        return None
    if type(bound) not in (int,float) or not isfinite(bound) or bound<0:
        raise ValueError("Biên sai số phải hữu hạn và không âm")
    # Dùng cùng hợp đồng camera như M18. Không chọn hướng từ thứ tự camera.
    if pose_frame.choose(width,depth,cameras,mode="centroid") is None:
        return None
    centers = [c["camera_xyz"] for c in cameras]
    if len({(float(p[0]),float(p[1])) for p in centers})!=len(centers):
        return None
    x,y = (fsum(float(v[i]) for v in centers)/len(centers)-length/2
           for i,length in enumerate((width,depth)))
    # Không giả định miền vuông có trục dài duy nhất. Luôn từ chối trong dải bất định.
    tol = bound+1e-6
    if min(abs(x),abs(y))<=tol or abs(width-depth)<=2*tol:
        return None
    return Axes(False,x>0,y>0) if width<depth else Axes(True,y>0,x>0)


def extract(cloud, width, depth, step, cameras, extractor, *, enabled=False, bound=None):
    """Trả None khi chưa đủ dữ liệu để tạo đề xuất. Không xóa danh sách cũ."""
    if enabled is False:
        return None
    if enabled is not True or type(step) not in (float,int) or not isfinite(step) or step<=0:
        raise ValueError("Cờ hoặc bước lưới không hợp lệ")
    option = choose(width,depth,cameras,bound=bound)
    if option is None:
        return None
    xyz, labels, sources = cloud
    if (xyz.ndim!=2 or xyz.shape[1]!=3 or not len(xyz) or xyz.dtype.kind!="f"
            or not np.isfinite(xyz).all() or labels.shape!=sources.shape
            or sources.shape!=(len(xyz),) or sources.dtype.kind not in "iu"
            or sources.min()<0 or sources.max()>=len(cameras) or np.any(xyz[:,:2]<0)
            or np.any(xyz[:,0]>width) or np.any(xyz[:,1]>depth)):
        raise ValueError("Nguồn hoặc tọa độ ngoài phạm vi")
    w,h = option.size(width,depth)
    points = option.points(xyz,width,depth)
    points[:,:2] = np.round(points[:,:2],6)
    objects, _, _ = extractor(points,labels,sources,w,h,step)
    result = []
    for obj in objects:
        mapping = {f"C{i+1}":c["id"] for i,c in enumerate(cameras)}
        views = obj["views"]
        if not views or len(set(views))!=len(views) or not set(views)<=mapping.keys():
            raise ValueError("Thiếu hoặc sai nguồn vật thể")
        result.append(dict(obj,rect=option.inverse().box(obj["rect"],w,h),
                           views=[mapping[name] for name in views]))
    return result
