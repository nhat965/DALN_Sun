"""K18. Đo cạnh trước phân công ID. Không dùng danh tính, camera ID hoặc vùng làm đặc trưng."""
from collections import deque
from dataclasses import dataclass
from math import exp, isfinite, sqrt
from statistics import median

from . import axes, graph, observations

SPATIAL = ("xy","d2","mahalanobis","scoreLower","scoreUpper","edge","crop","weightLower","weightUpper")
ANGLES = ("foot","middle","median","epipolar","missing","footBorder","medianBorder")
MOTION = ("history","pastXY","pastFoot","pastMedian","changeXY","changeFoot","spreadXY")
SETS = {"xy":SPATIAL, "axis":SPATIAL+ANGLES, "past":SPATIAL+ANGLES+MOTION}


@dataclass(frozen=True, slots=True)
class Model:
    tier: str
    coef: tuple
    bias: float

    def __post_init__(self):
        if (self.tier not in SETS or type(self.coef) is not tuple or len(self.coef)!=len(SETS[self.tier])
                or not all(type(v) in (int,float) and isfinite(v) for v in (*self.coef,self.bias))):
            raise ValueError("Bộ hệ số cạnh sai")

    def __call__(self, values):
        if len(values)!=len(SETS["past"]) or not all(map(isfinite,values)):
            raise ValueError("Đặc trưng không hợp lệ")
        logit = self.bias + sum(w*x for w,x in zip(self.coef,values))
        if not isfinite(logit):
            raise ValueError("Logit cạnh không hữu hạn")
        return 1./(1.+exp(-max(-40.,min(40.,logit))))


@dataclass(frozen=True, slots=True)
class Initial:
    frame: int
    data: tuple
    groups: tuple
    reference: tuple
    logits: tuple
    edges: tuple
    solution: object
    features: dict
    eligible: frozenset

    @property
    def blocks(self):
        return tuple(g.sources for g in self.groups)

    @property
    def live(self):
        return tuple(i for i,v in enumerate(self.logits) if v>=0)

    def evidence(self):
        return [[*g.xy,list(map(list,g.sources)),v] for g,v in zip(self.groups,self.logits,strict=True)]


def finite_scores(support,groups,data):
    values = tuple(support(groups,data))
    if len(values)!=len(groups) or not all(map(isfinite,values)):
        raise ValueError("Thiếu logit hoặc giá trị không hữu hạn")
    return values


def position(a,b,limit):
    d = axes.compare(a,b)
    absent = sum(d[k] is None for k in ANGLES[:4])
    return (d["current"],*(min(4.*limit,d[k] if d[k] is not None else d["current"])
                           for k in ANGLES[:4]),absent)


class Features:
    def __init__(self, scope, cameras, *, height, raster, margin):
        if set(cameras)!=set(scope.cameras) or scope.fps<=0:
            raise ValueError("Hồ sơ camera không khớp")
        self.scope = scope
        self.geometry = dict(height=height,raster=tuple(raster),margin=margin)
        self.cameras = cameras
        self.base = graph.Graph(scope)
        self.history = deque(maxlen=self.base.window)
        self.failed = False

    def vector(self, u, v, quality):
        a,b = u.observation,v.observation
        x,y = a.sample,b.sample
        dx,dy = axes.difference(x.xy,y.xy)
        maha = sqrt((x.uncertainty+y.uncertainty).distance2(dx,dy))
        prior = []
        radius = self.base.cfg.radius
        for lag in self.base.lags:
            if lag>len(self.history):
                break
            bank = self.history[-lag]
            if a.track in bank and b.track in bank:
                prior.append(position(bank[a.track],bank[b.track],radius))
        d,foot,mid,center,skew,missing = position(u,v,radius)
        spatial = (d,d*d,maha,*sorted((x.score,y.score)),quality,int(u.border)+int(v.border),
                   *sorted((x.weight,y.weight)))
        border = int(u.border or v.border)
        angular = (foot,mid,center,skew,missing,foot*border,center*border)
        med = [median(min(4.*radius,p[j]) for p in prior) if prior else orig
               for j,orig in ((0,d),(1,foot),(3,center))]
        motion = (len(prior)/len(self.base.lags),*med, d-med[0],foot-med[1],
                  median(abs(min(4.*radius,p[0])-med[0]) for p in prior) if prior else 0.)
        out = spatial+angular+motion
        if len(out)!=len(SETS["past"]) or not all(map(isfinite,out)):
            raise ValueError("Sai kích thước hoặc giá trị đặc trưng")
        return out

    def step(self,t,batch,support):
        if self.failed:
            raise RuntimeError("Cần phát lại từ đầu")
        self.failed = True
        data = tuple(batch)
        observations.unique_frame(data)
        if any(o.sample.embedding is not None for o in data):
            raise ValueError("Hồ sơ chỉ dùng hình học")
        groups,edges,solution = self.base.step(t,data)
        reference = tuple(graph.fuse(g.members,robust=False) for g in groups)
        logits = finite_scores(support,reference,data)
        tokens = sorted(o.sample.token for o in data if o.sample.xy is not None)
        active = {s for g,l in zip(groups,logits,strict=True) if l>=0 for s in g.sources}
        view = {o.sample.token:axes.axis(o,self.cameras,**self.geometry) for o in data
                if o.sample.xy is not None}
        features = {}
        eligible = set()
        for e in edges:
            if e.allowed:
                left,right = tokens[e.i],tokens[e.j]
                eligible.add((left,right))
                if left in active and right in active:
                    features[left,right] = self.vector(view[left],view[right],e.value)
        self.history.append({v.observation.track:v for v in view.values()})
        self.failed = False
        return Initial(t,data,tuple(groups),reference,logits,tuple(edges),solution,features,frozenset(eligible))
