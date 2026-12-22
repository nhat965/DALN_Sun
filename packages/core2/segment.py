"""K16. Điểm trên đoạn đo, không dùng mã toàn cục, ngoại hình hay nhãn."""
from collections import deque
from dataclasses import dataclass,replace
from math import dist,hypot,isfinite
from statistics import median

from . import observations,projection

MONO = ("length","gap","aspect","score","angle","width","height","depth","shift","offAxis",
        "relativeTop","residualFoot","residualHead","transverse","overlap","squareGap","gapDepth","gapAspect")
VIEWS = tuple(f"{axis}_{field}" for axis in ("net","mid","foot")
              for field in ("nearest","strongest","mean","anchor","mass"))
HISTORY = ("support","previousGap","previousScore","previousHeight","deltaHeight","deltaGap",
           "deltaScore","motionNet","motionFoot","pastPreference")
SETS = {"mono":MONO,"views":MONO+VIEWS,"history":MONO+VIEWS+HISTORY}
MODES = ("control","midpoint",*SETS)


@dataclass(frozen=True,slots=True)
class Model:
    name: str
    bias: float
    coef: tuple

    def __post_init__(self):
        if (self.name not in SETS or type(self.coef) is not tuple or len(self.coef)!=len(SETS[self.name])
                or not all(map(isfinite,(self.bias,*self.coef)))):
            raise ValueError("Sai hệ số")

    def predict(self,features):
        if len(features)!=len(self.coef) or not all(map(isfinite,features)):
            raise ValueError("Sai dữ liệu đặc trưng")
        raw = self.bias+sum(x*y for x,y in zip(self.coef,features,strict=True))
        if not isfinite(raw):
            raise ValueError("Không thể nội suy")
        return max(0.,min(1.,raw))


def point(a,b,w):
    if not 0<=w<=1:
        raise ValueError("Vượt biên đoạn")
    return a if w==0 else b if w==1 else (a[0]+w*(b[0]-a[0]),a[1]+w*(b[1]-a[1]))


def coverage(target,other):
    a,b,c,d = target
    u,v,x,y = other
    return max(0.,min(c,x)-max(a,u))*max(0.,min(d,y)-max(b,v))/((c-a)*(d-b))


def mono(o,q,cam,frame):
    s = o.sample
    l,t,r,b = s.box
    u,w,h = (l+r)*.5,r-l,b-t
    fx,fy,cx,cy = cam.intrinsics
    origin = cam.center[:2]
    z = cam.center[2]
    if z<=0:
        raise ValueError("Camera không cao hơn sàn")
    gap = dist(q.visible,q.base)
    length = dist(q.visible,q.adjusted)
    depth = dist(q.visible,origin)/z
    spread = max((coverage(s.box,x.sample.box) for x in frame
                  if x.sample.camera==s.camera and x.sample.token!=s.token),default=0.)
    lower = cam.pixel(*q.adjusted,0.)
    upper = cam.pixel(*q.adjusted,1.70)
    if lower is None or upper is None:
        raise ValueError("Không chiếu lại được trục người ở giả thuyết chính")
    values = (length,gap,w/h,s.score,(b-cy)/fy,w/fx,h/fy,depth,dist(q.base,q.adjusted),
              abs(u-cx)/fx,(t-cy)/fy,(lower[1]-b)/h,(upper[1]-t)/h,
              abs(.5*(lower[0]+upper[0])-u)/w,spread,gap*gap,gap*depth,gap*w/h)
    if not all(map(isfinite,values)) or len(values)!=len(MONO):
        raise ValueError("Đặc trưng hình học không hợp lệ")
    return values


def multiview(camera,q,angles,radius):
    """Mỗi camera khác có tối đa một đóng góp, cả khi có nhiều người trong một góc."""
    result = []
    for p in (q.adjusted,point(q.adjusted,q.visible,.5),q.visible):
        minimum,weighted,anchors = [],[],[]
        for c,items in sorted(angles.items()):
            if camera==c or not items:
                continue
            ds = [dist(p,x) for x,weight,anchor in items]
            minimum.append(min(ds))
            scores = [weight/(1+(d/radius)**2) for d,(_,weight,_) in zip(ds,items,strict=True)]
            weighted.append(max(scores))
            anchors.append(max((v for v,(_,_,flag) in zip(scores,items,strict=True) if flag),default=0.))
        result.extend((min([2.*radius,*minimum]),max(weighted,default=0.),sum(weighted)/max(1,len(weighted)),
                       max(anchors,default=0.),sum(weighted)))
    return tuple(result)


class Extract:
    def __init__(self,scope,cameras,radius):
        if set(scope.cameras)!=set(cameras) or not isfinite(radius) or radius<=0:
            raise ValueError("Sai camera hoặc bán kính")
        self.scope,self.cameras,self.radius = scope,cameras,radius
        self.t = scope.first_frame
        self.history = {}

    def _past(self,o,q,values,angles):
        prev = self.history.get(o.track,())
        qgap,score,height = values[1],values[3],values[6]
        preference = angles[12]-angles[2]
        if not prev:
            return (0.,qgap,score,height,0.,0.,0.,0.,0.,preference)
        gap,s,h,prior = (median(z[k] for z in prev) for k in range(4))
        return (len(prev)/self.scope.fps,gap,s,h,height-h,qgap-gap,score-s,
                dist(q.adjusted,prev[-1][4]),dist(q.visible,prev[-1][5]),prior)

    def step(self,t,frame,choices,tier):
        if (tier not in SETS or t!=self.t or any(o.scope!=self.scope or o.frame!=t for o in frame)):
            raise ValueError("Sai khung hoặc cấu hình")
        observations.unique_frame(frame)
        angles = {}
        for o,q in zip(frame,choices,strict=True):
            q.apply(o,"control")
            if q.adjusted is not None:
                angles.setdefault(o.sample.camera,[]).append((q.adjusted,o.sample.weight,q.reason=="foot"))
        data = {}
        # Chỉ giữ quá khứ liên tục của đoạn, không nhớ qua khoảng khuyết.
        pending = {}
        for o,q in zip(frame,choices,strict=True):
            if q.reason!=projection.SWAP:
                continue
            c = o.sample.camera
            base = mono(o,q,self.cameras[c],frame)
            views = () if tier=="mono" else multiview(c,q,angles,self.radius)
            long = ()
            if tier=="history":
                long = self._past(o,q,base,views)
                pending[o.track] = (base[1],base[3],base[6],views[12]-views[2],q.adjusted,q.visible)
            data[o.sample.token] = base+views+long
        if tier=="history":
            self.history = {z:self.history.get(z,deque(maxlen=self.scope.fps)) for z in pending}
            for z,s in pending.items():
                self.history[z].append(s)
        self.t += 1
        return data


def apply(frame,choices,mode,features,model=None):
    if (mode not in MODES or (mode in SETS)!=(model is not None)
            or (model and model.name!=mode)):
        raise ValueError("Mô hình không khớp")
    batch,updates = [],{}
    for o,q in zip(frame,choices,strict=True):
        q.apply(o,"control")
        if q.reason!=projection.SWAP or mode=="control":
            batch.append(o)
            continue
        weight = .5 if mode=="midpoint" else model.predict(features[o.sample.token])
        updates[o.sample.token] = weight
        pt = point(q.adjusted,q.visible,weight)
        batch.append(replace(o,sample=replace(o.sample,xy=pt)))
    if set(features)!=(updates.keys() if model else set()):
        raise ValueError("Sai tập nguồn can thiệp")
    return tuple(batch),updates
