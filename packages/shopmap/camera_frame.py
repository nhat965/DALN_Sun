"""Chuẩn hóa tám cách đặt trục XY cho ShopMap. Chỉ trả hộp trong hệ ban đầu."""
from dataclasses import dataclass
from itertools import product
from math import isfinite

import numpy as np

from .object_stability import _mm


@dataclass(frozen=True)
class Axes:
    swap: bool
    flip_x: bool
    flip_y: bool

    def size(self, width, depth):
        return (depth, width) if self.swap else (width, depth)

    def inverse(self):
        return Axes(True,self.flip_y,self.flip_x) if self.swap else self

    def points(self, points, width, depth):
        out = points.astype(np.float64,copy=True)
        w, h = self.size(width,depth)
        if self.swap:
            out[:,0],out[:,1] = points[:,1],points[:,0]
        if self.flip_x:
            out[:,0] = w-out[:,0]
        if self.flip_y:
            out[:,1] = h-out[:,1]
        return out

    def box(self, rect, width, depth):
        x,y,r,b = _mm(rect)
        w,h = round(width*1000), round(depth*1000)
        if not (0 <= x < r <= w and 0 <= y < b <= h):
            raise ValueError("Hộp ngoài vùng quan sát")
        if self.swap:
            x,y,r,b,w,h = y,x,b,r,h,w
        if self.flip_x:
            x,r = w-r,w-x
        if self.flip_y:
            y,b = h-b,h-y
        return [a/1000 for a in (x,y,r,b)]


ALL = tuple(Axes(*bits) for bits in product((False,True),repeat=3))


def canonical(width, depth, cameras):
    """Chọn theo kích thước và tâm camera, không dùng người hoặc nhãn phân đoạn."""
    if (not all(type(x) in (int,float) and isfinite(x) and x>0 and round(x,3)==x for x in (width,depth))
            or len(cameras)<2 or any(type(c["id"]) is not str or not c["id"] for c in cameras)
            or len(set(c["id"] for c in cameras))!=len(cameras)):
        raise ValueError("Thiếu tỷ lệ danh định hoặc sai camera")
    ordered = sorted(cameras,key=lambda c:c["id"])
    locations = np.asarray([c["camera_xyz"] for c in ordered],dtype=np.float64)
    if locations.shape != (len(ordered),3) or not np.isfinite(locations).all():
        raise ValueError("Sai tọa độ camera")
    def rank(axes):
        coords = axes.points(locations,width,depth)
        return (*axes.size(width,depth), *np.round(coords[:,:2].ravel(),6))
    winner = min(ALL,key=rank)
    if sum(rank(a)==rank(winner) for a in ALL) != 1:
        raise ValueError("Camera không phân biệt được hướng trục")
    return winner


def extract(cloud, width, depth, step, cameras, extractor, *, enabled=False):
    xyz, labels, sources = cloud
    if enabled is False:
        return extractor(xyz,labels,sources,width,depth,step)[0]
    if enabled is not True or type(step) not in (int,float) or not isfinite(step) or step<=0:
        raise ValueError("Cờ hoặc lưới không hợp lệ")
    axes = canonical(width,depth,cameras)
    if (xyz.ndim!=2 or xyz.shape[1]!=3 or not len(xyz) or not np.isfinite(xyz).all()
            or xyz.dtype.kind!="f" or labels.shape!=sources.shape or sources.shape!=(len(xyz),)
            or sources.dtype.kind not in "iu" or sources.min()<0 or sources.max()>=len(cameras)
            or np.any(xyz[:,:2]<0) or np.any(xyz[:,0]>width) or np.any(xyz[:,1]>depth)):
        raise ValueError("Sai đám mây điểm hoặc nguồn camera")
    w,h = axes.size(width,depth)
    data = axes.points(xyz,width,depth)
    data[:,:2] = np.round(data[:,:2],6)
    boxes, _, _ = extractor(data,labels,sources,w,h,step)
    back = axes.inverse()
    return [dict(obj,rect=back.box(obj["rect"],w,h)) for obj in boxes]
