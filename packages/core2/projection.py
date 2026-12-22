"""K15. Giữ các giả thuyết hình học tách biệt cho cùng quan sát."""
from dataclasses import dataclass, replace
from math import isfinite

MODES = ("control", "geometry", "visible", "recompute", "targeted")
SWAP = "inferred_head"


@dataclass(frozen=True, slots=True)
class Hypotheses:
    camera: int
    local: str
    detection: int
    reason: str
    adjusted: tuple | None
    base: tuple | None
    visible: tuple | None
    recompute: tuple | None

    def __post_init__(self):
        if self.reason not in ("outside", "foot", SWAP, "clipped_head", "foot_outside"):
            raise ValueError("Chưa khai báo loại chiếu")
        for point in (self.base,self.adjusted,self.visible,self.recompute):
            if self.reason=="outside":
                if point is not None:
                    raise ValueError("Tạo điểm ngoài miền")
            elif type(point) is not tuple or len(point)!=2 or not all(map(isfinite,point)):
                raise ValueError("Điểm thử nghiệm lỗi")
        if self.reason!=SWAP and (self.base!=self.visible or self.adjusted!=self.recompute):
            raise ValueError("Can thiệp ngoài vùng đã đăng ký")

    def apply(self, observation, mode):
        s = observation.sample
        if (self.camera,self.local,self.detection,self.adjusted)!=(s.camera,s.local,s.detection,s.xy):
            raise ValueError("Nhầm hộp hoặc điểm nguồn")
        if mode not in MODES:
            raise ValueError("Chế độ chiếu ngoài giao thức")
        pt = (self.visible if self.reason==SWAP else self.adjusted) if mode=="targeted" else (
            self.adjusted if mode=="control" else self.base if mode=="geometry" else getattr(self,mode))
        return observation if pt==s.xy else replace(observation,sample=replace(s,xy=pt))

    def record(self):
        return [self.camera,self.local,self.detection,self.reason,self.adjusted,self.base,self.visible,self.recompute]

    @classmethod
    def from_record(cls,data):
        return cls(*data[:4], *(None if v is None else tuple(v) for v in data[4:]))


def apply_frame(frame,choices,mode):
    if mode not in MODES:
        raise ValueError("Chế độ chiếu ngoài giao thức")
    return tuple(p.apply(o,mode) for o,p in zip(frame,choices,strict=True))
