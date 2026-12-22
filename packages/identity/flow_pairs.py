"""T37 · Ghép cặp bằng độ dịch quang học, chỉ ở một camera và một phiên."""
from math import ceil, floor
import cv2 as cv
import numpy as np

from .namespace_handoff import _pairs


def _inside(keys,width,height):
    return ((keys[:,0]>=0) & (keys[:,0]<width) & (keys[:,1]>=0) & (keys[:,1]<height)
            & np.isfinite(keys).all(axis=1))


def _features(gray,box):
    _,x,y,u,v,_ = box
    h,w = gray.shape
    x,u = max(0,ceil(x)),min(w,floor(u))
    y,v = max(0,ceil(y+.30*(v-y))),min(h,floor(y+.90*(v-y)))
    if u-x<4 or v-y<4:
        return np.empty((0,2),dtype=np.float32)
    points = cv.goodFeaturesToTrack(gray[y:v,x:u],maxCorners=24,qualityLevel=.01,minDistance=4)
    if points is None:
        return np.empty((0,2),dtype=np.float32)
    return points.reshape(-1,2)+np.array([x,y],dtype=np.float32)


def _offsets(previous,current,boxes):
    groups = [_features(previous,b) for b in boxes]
    if not any(map(len,groups)):
        return [(0.,0.,0) for _ in boxes]
    points = np.concatenate(groups)
    h,w = previous.shape
    params = dict(winSize=(21,21),maxLevel=3,criteria=(cv.TERM_CRITERIA_EPS|cv.TERM_CRITERIA_COUNT,30,.01))
    forward,valid,_ = cv.calcOpticalFlowPyrLK(previous,current,points,None,**params)
    forward = forward.reshape(-1,2)
    mask = valid.reshape(-1).astype(bool) & _inside(forward,w,h)
    candidates = np.flatnonzero(mask)
    if len(candidates):
        returned,ok,_ = cv.calcOpticalFlowPyrLK(current,previous,forward[candidates],None,**params)
        returned = returned.reshape(-1,2)
        mask[candidates] &= (ok.reshape(-1).astype(bool) & _inside(returned,w,h)
                             & (np.linalg.norm(returned-points[candidates],axis=1)<1))
    shifts = []
    start = 0
    for group in groups:
        sl = slice(start,start+len(group))
        motion = (forward[sl]-group)[mask[sl]]
        dx,dy = np.median(motion,axis=0) if len(motion)>=4 else (0.,0.)
        shifts.append((float(dx),float(dy),len(motion)))
        start += len(group)
    return shifts


def _pair_indices(left,right):
    a = [[i,*row[1:]] for i,row in enumerate(left)]
    b = [[i,*row[1:]] for i,row in enumerate(right)]
    result = sorted((i,j) for i,j,_,_ in _pairs(a,b))
    if any(len({t[k] for t in result})!=len(result) for k in (0,1)):
        raise ValueError("Vi phạm ghép một đối một")
    return result


def predict(previous,current,left,right,*,enabled=False):
    """Đầu ra chỉ dùng chỉ số hộp trong hai khung. Không cấp hoặc phục hồi ID."""
    if enabled is False:
        return None
    if (enabled is not True or previous.ndim!=2 or previous.shape!=current.shape
            or previous.dtype!=np.uint8 or current.dtype!=np.uint8):
        raise ValueError("Sai raster hai khung")
    for row in (left,right):
        if (len({box[0] for box in row})!=len(row)
                or any(len(b)!=6 or not np.isfinite(b[1:]).all() or b[1]>=b[3] or b[2]>=b[4]
                       or not 0<b[5]<=1 for b in row)):
            raise ValueError("Hộp hoặc mã trùng trong ảnh")
    offsets = _offsets(previous,current,left) if right else [(0.,0.,0)]*len(left)
    moved = [[k,x+dx,y+dy,u+dx,v+dy,score] for (k,x,y,u,v,score),(dx,dy,_) in zip(left,offsets,strict=True)]
    raw,flow = _pair_indices(left,right),_pair_indices(moved,right)
    old = sorted((i,j) for i,a in enumerate(left) for j,b in enumerate(right) if a[0]==b[0])
    return dict(local=old,raw=raw,flow=flow,both=sorted(set(raw)&set(flow)),
                support=[n for _,_,n in offsets])
