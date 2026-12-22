"""Bằng chứng hình học của hai hộp trong ảnh đã khử méo. Không cần nhận dạng."""
from dataclasses import dataclass
from math import dist, hypot, isfinite
from statistics import median


MEASURES = ("current", "foot", "top", "middle", "median", "same_level", "epipolar")


@dataclass(frozen=True, slots=True)
class Axis:
    observation: object
    origin: tuple
    unit: tuple
    levels: tuple
    span: tuple
    height: float
    border: bool


def difference(a, b):
    return tuple(x-y for x,y in zip(a,b,strict=True))


def cross(u, v):
    a,b,c = u
    d,e,f = v
    return b*f-c*e, c*d-a*f, a*e-b*d


def dot(a, b):
    return sum(x*y for x,y in zip(a,b,strict=True))


def skew_gap(c, u, d, v):
    """Khoảng cách giữa hai đường thẳng chứa tia. Không kiểm độ sâu dương ở phép đo này."""
    normal = cross(u,v)
    norm = hypot(*normal)
    delta = difference(c,d)
    if norm < 1e-10:
        # Hai phương gần song song, khoảng cách hai đường song song là giới hạn sử dụng.
        return (hypot(*cross(delta,u))+hypot(*cross(delta,v)))*.5
    return abs(dot(delta, normal))/norm


def same_level(span_a, span_b):
    """Tối thiểu hóa chênh lệch giữa hai giao điểm ở cùng mặt phẳng trong một dải cao độ."""
    if None in (*span_a,*span_b):
        return None
    start = difference(span_a[0],span_b[0])
    end = difference(span_a[1],span_b[1])
    vector = difference(end,start)
    length = dot(vector,vector)
    w = .5 if length < 1e-20 else min(1.,max(0.,-dot(start,vector)/length))
    return hypot(*(x+w*v for x,v in zip(start,vector,strict=True)))


def axis(observation, cameras, *, height, raster, margin):
    if (not isfinite(height) or height<=0 or not isfinite(margin) or margin<0 or
            len(raster)!=2 or any(type(z) is not int or z<=2*margin for z in raster)):
        raise ValueError("Cấu hình mặt phẳng hoặc ảnh không hợp lệ")
    s = observation.sample
    if s.camera not in observation.scope.cameras or s.camera not in cameras or s.xy is None:
        raise ValueError("Không có camera hoặc điểm sàn")
    camera = cameras[s.camera]
    l,t,r,b = s.box
    u,m = (l+r)*.5, (t+b)*.5
    fx,fy,cx,cy = camera.intrinsics
    vector = ((u-cx)/fx, (m-cy)/fy, 1.)
    ray = tuple(dot(camera.rotation[j:j+3],vector) for j in (0,3,6))
    scale = hypot(*ray)
    unit = tuple(x/scale for x in ray)
    def project(v,z):
        hit = camera.intersect(u,v,z)
        return None if hit is None else hit[0]
    levels = tuple(project(b+(t-b)*f,height*f) for f in (0.,.25,.5,.75,1.))
    span = project(m,0.),project(m,height)
    edge = l<=margin or t<=margin or r>=raster[0]-margin or b>=raster[1]-margin
    return Axis(observation, camera.center, unit, levels, span, height, edge)


def compare(a, b):
    x,y = a.observation,b.observation
    if (x.scope!=y.scope or x.frame!=y.frame or x.sample.camera==y.sample.camera or
            a.height!=b.height):
        raise ValueError("Cặp không đồng nhất phiên, khung, camera hoặc dải đo")
    ds = tuple(None if p is None or q is None else dist(p,q)
               for p,q in zip(a.levels,b.levels,strict=True))
    measures = (dist(x.sample.xy,y.sample.xy), ds[0], ds[4], ds[2],
                None if None in ds else median(ds), same_level(a.span,b.span),
                skew_gap(a.origin,a.unit,b.origin,b.unit))
    if any(x is not None and (not isfinite(x) or x<0) for x in measures):
        raise ValueError("Độ lệch không hữu hạn")
    return dict(zip(MEASURES, measures, strict=True))
