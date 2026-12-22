"""M21 · Giữ hướng của cùng bản dựng khi chỉ một số nguồn điểm còn hoạt động."""
from dataclasses import dataclass
from math import isfinite
import re

import numpy as np

from . import bounded_frame as model


def _snapshot(cameras):
    result = []
    for c in cameras:
        xyz = tuple(c["camera_xyz"])
        if (not isinstance(c["id"],str) or not c["id"] or len(xyz)!=3
                or not all(type(v) in (int,float) and isfinite(v) for v in xyz)):
            raise ValueError("Thiếu mã hoặc tâm camera")
        result.append((c["id"],xyz))
    if len(result)<2 or len(result)!=len(dict(result)):
        raise ValueError("Trùng hoặc thiếu nguồn")
    return tuple(result)


@dataclass(frozen=True)
class Reference:
    store: str
    frame: str
    calibration: str
    width: float
    depth: float
    grid: float
    bound: float
    poses: tuple


def freeze(scope, width, depth, grid, cameras, *, bound=None):
    """Bên nhập đã kiểm phiên bản bản đồ và hiệu chuẩn. Biên chỉ áp dụng cho lần chọn trục."""
    store,frame,calibration = scope
    if (not isinstance(store,str) or not store or not isinstance(frame,str)
            or not re.fullmatch(r"shopmap:[0-9a-f]{64}",frame)
            or not isinstance(calibration,str) or not re.fullmatch(r"[0-9a-f]{64}",calibration)
            or type(grid) not in (float,int) or not isfinite(grid) or grid<=0):
        raise ValueError("Sai cửa hàng, khung, phiên bản hoặc độ phân giải")
    poses = _snapshot(cameras)
    if model.choose(width,depth,cameras,bound=bound) is None:
        return None
    return Reference(store,frame,calibration,width,depth,grid,bound,poses)


def extract(reference, scope, cameras, cloud, extractor, *, enabled=False):
    """Chỉ số nguồn thuộc thứ tự cameras đầu vào. Tâm phải thuộc đúng hiệu chuẩn gốc."""
    if enabled is False:
        return None
    if enabled is not True:
        raise ValueError("Cờ không hợp lệ")
    if reference is None:
        return None
    if tuple(scope)!=(reference.store,reference.frame,reference.calibration):
        raise ValueError("Khác phạm vi bản dựng")
    active = _snapshot(cameras)
    if not set(active)<=set(reference.poses):
        raise ValueError("Camera ngoài bản dựng hoặc đã di chuyển")
    xyz,labels,src = cloud
    if (src.shape!=(len(xyz),) or not len(src) or src.dtype.kind not in "iu"
            or src.min()<0 or src.max()>=len(active)):
        raise ValueError("Sai chỉ số nguồn hiện có")
    index = {p:i for i,p in enumerate(reference.poses)}
    order = np.array([index[p] for p in active])
    remapped = order[src]
    full = [dict(id=k,camera_xyz=v) for k,v in reference.poses]
    result = model.extract((xyz,labels,remapped),reference.width,reference.depth,
                           reference.grid,full,extractor,bound=reference.bound,enabled=True)
    available = {reference.poses[i][0] for i in set(remapped)}
    if result is None or any(not set(v["views"])<=available for v in result):
        raise ValueError("Trích xuất đã gán nguồn ngoài đám mây")
    return result
