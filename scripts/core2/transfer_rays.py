"""Tia EXT-D3 từ homography mặt sàn và tâm, không giả lập nội tại camera."""
from dataclasses import dataclass
from math import dist, hypot, isfinite

from . import transfer_engine as engine
from packages.core2 import axes

np = engine.wild.np


@dataclass(frozen=True)
class SourceRay:
    center: tuple
    ground: object
    horizon: float = 0.

    def __post_init__(self):
        if (len(self.center) != 3 or not all(map(isfinite,self.center)) or self.center[2] <= 0
                or np.shape(self.ground) != (3,3) or not np.isfinite(self.ground).all()
                or np.linalg.matrix_rank(self.ground) != 3):
            raise ValueError("Tâm hoặc homography mặt sàn không hợp lệ")

    def ray(self,u,v):
        x,y,w = self.ground @ (u,v,1.)
        a,b,c = self.center
        # Đưa điểm mặt sàn thuần nhất về tia từ tâm. Không chia cho w tại chân trời.
        return float(x-a*w),float(y-b*w),float(-c*w)

    def xy(self,u,v,z):
        x,y,w = self.ray(u,v)
        a,b,c = self.center
        if abs(w) <= self.horizon*c or w == 0:
            return None
        scale = (z-c)/w
        return (a+x*scale,b+y*scale) if scale > 0 else None


def from_planes(pair,height=1.7,zoom=3):
    """H(z) = [p1,p2,p4+z p3], world theo m, ảnh đầu vào thu nhỏ zoom lần."""
    floor,top = pair
    if (not height > 0 or not zoom > 0 or not np.array_equal(floor[:,:2],top[:,:2])):
        raise ValueError("Hai mặt phẳng khác máy hoặc thang ảnh không hợp lệ")
    linear = np.column_stack((floor[:,:2],(top[:,2]-floor[:,2])/height))
    origin = tuple(map(float,-np.linalg.solve(linear,floor[:,2])))
    return SourceRay(origin,np.linalg.inv(floor) @ np.diag([zoom,zoom,1.]))


def hall(cameras):
    return {i:SourceRay(tuple(map(float,c.center)),c.h @ np.diag(c.scale),1e-8) for i,c in cameras.items()}


def axis(observation,cameras,*,height,raster,margin):
    """Dùng giao diện Axis sẵn có cho rig có homography hoặc hai mặt phẳng."""
    s = observation.sample
    if (s.camera not in observation.scope.cameras or s.camera not in cameras or s.xy is None
            or not isfinite(height) or height <= 0 or not 0 <= margin < min(raster)/2):
        raise ValueError("Sai điểm quan sát hoặc hình học")
    cam = cameras[s.camera]
    l,t,r,b = s.box
    u,v = (l+r)/2,(t+b)/2
    ray = cam.ray(u,v)
    norm = hypot(*ray)
    if not norm or not isfinite(norm):
        raise ValueError("Tia không xác định")
    levels = tuple(cam.xy(u,b+(t-b)*f,height*f) for f in (0.,.25,.5,.75,1.))
    span = cam.xy(u,v,0.),cam.xy(u,v,height)
    crop = l <= margin or t <= margin or r >= raster[0]-margin or b >= raster[1]-margin
    return axes.Axis(observation,cam.center,tuple(z/norm for z in ray),levels,span,height,crop)


def verify(cameras,projectors,data):
    if not cameras or set(cameras) != set(projectors):
        raise ValueError("Khác tập camera")
    measurements = {c:dict(pairs=0,unknown=0,maximum=0.) for c in cameras}
    for seq in data:
        for o in seq.values():
            s = o.sample
            if s.xy is None:
                continue
            camera, plane = cameras[s.camera],projectors[s.camera][1]
            l,t,r,b = s.box
            u = (l+r)/2
            counts = measurements[s.camera]
            for v in (t,b,(t+b)/2):
                for z in (0.,1.7):
                    a,bxy = camera.xy(u,v,z),plane(u,v,z)
                    if (a is None) != (bxy is None):
                        raise ValueError("Khác phía mặt phẳng chiếu")
                    if a is None:
                        counts["unknown"] += 1
                        continue
                    err = dist(a,bxy)
                    if not isfinite(err) or err > 1e-6*max(1.,hypot(*bxy)):
                        raise ValueError("Sai giao tia với mặt phẳng")
                    counts["pairs"] += 1
                    counts["maximum"] = max(counts["maximum"],err)
    if any(not m["pairs"] for m in measurements.values()):
        raise ValueError("Chưa đối chiếu đủ camera")
    return measurements
