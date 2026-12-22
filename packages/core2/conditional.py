"""K20. Ước lượng bằng chứng cạnh có điều kiện theo phân hoạch gốc."""
from dataclasses import dataclass, replace
from math import isfinite

from . import affinity

BASE = affinity.SETS["past"]
GEOMETRY = ("xy","d2","mahalanobis","edge","foot","middle","median","epipolar")
BORDER = ("crop","missing","footBorder","medianBorder")
INTERACTIONS = {"member":(),"geometry":GEOMETRY,"border":BORDER,"joint":GEOMETRY+BORDER}
MODES = ("control","past",*INTERACTIONS)


def features(tier):
    return BASE+("member",)+tuple("member_"+name for name in INTERACTIONS[tier])


def flags(initial):
    """Trạng thái trước khi đề xuất thay thành viên, không dựa vào danh tính đầu ra."""
    groups = initial.blocks
    owner = {s:i for i in initial.live for s in groups[i]}
    if len(owner)!=sum(len(groups[i]) for i in initial.live):
        raise ValueError("Nguồn thuộc hai nhóm")
    flags = {}
    for a,b in initial.features:
        if a not in owner or b not in owner or a[0]==b[0] or (a,b) not in initial.eligible:
            raise ValueError("Cạnh không đủ điều kiện hoặc ra ngoài nhóm giữ lại")
        flags[a,b] = owner[a]==owner[b]
    return flags


def design(values,inside,tier):
    if type(inside) is not bool or len(values)!=len(BASE) or not all(map(isfinite,values)):
        raise ValueError("Sai cờ phân hoạch hoặc giá trị cạnh")
    return tuple(values)+(int(inside),)+tuple(int(inside)*values[BASE.index(k)] for k in INTERACTIONS[tier])


@dataclass(frozen=True,slots=True)
class Conditional(affinity.Model):
    """Hai biểu thức tuyến tính theo cùng biến gốc, dùng chung hạng tử chính."""
    within: affinity.Model
    variant: str

    def __post_init__(self):
        affinity.Model.__post_init__(self)
        if (self.variant not in INTERACTIONS or self.tier!="past"
                or type(self.within) is not affinity.Model or self.within.tier!="past"):
            raise ValueError("Sai phiên bản điểm cạnh")

    def __call__(self,pair):
        values,inside = pair
        if type(inside) is not bool:
            raise ValueError("Thiếu cờ phân hoạch")
        return self.within(values) if inside else affinity.Model.__call__(self,values)


def build(tier,coef,bias):
    if (tier not in INTERACTIONS or len(coef)!=len(features(tier))
            or not all(type(v) in (int,float) and isfinite(v) for v in (*coef,bias))):
        raise ValueError("Hệ số điều kiện sai")
    n = len(BASE)
    inside = list(coef[:n])
    for k,w in zip(INTERACTIONS[tier],coef[n+1:],strict=True):
        inside[BASE.index(k)] += w
    within = affinity.Model("past",tuple(inside),bias+coef[n])
    return Conditional("past",tuple(coef[:n]),bias,within,tier)


def enrich(initial):
    flag = flags(initial)
    return replace(initial,features={edge:(value,flag[edge]) for edge,value in initial.features.items()})
