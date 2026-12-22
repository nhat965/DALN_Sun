"""D12. Phân rã sai lệch theo tia, bám mốc D11R. Chỉ chẩn đoán sau chấm."""
import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import product
from math import dist, floor, hypot, log2
from pathlib import Path
from statistics import median

from . import diagnostics, pair_index as audit, retail_geometry, runtime, score
from packages.core2 import geometry

INDEX = "cf2ad6584cc08d6b08f68ba27820a4ba8729cdad1488c6f4a7e48d29dd5130ad"
MEASURES = ("foot","head","adjusted","axis","envelope")
HEIGHT = 1.70
RESOLUTION = 640,360


def expected(cam, position):
    """Trục đứng và hộp thể tích danh định, tọa độ cùng hệ camera."""
    x,y = position
    endpoints = [cam.pixel(x,y,h) for h in (0.,HEIGHT)]
    corners = [cam.pixel(x+i,y+j,h) for i,j,h in product((-.5,.5),(-.5,.5),(0.,HEIGHT))]
    if None in endpoints or None in corners:
        return None,None
    left,top = map(min,zip(*corners))
    right,bottom = map(max,zip(*corners))
    w,h = RESOLUTION
    lo,hi = endpoints
    if lo[1]<hi[1]:
        hi,lo = lo,hi
    a,b = max(0.,hi[1]),min(float(h),lo[1])
    if a>=b:
        return None,(left,top,right,bottom)
    v = .5*(a+b)
    u = hi[0]+(v-hi[1])/(lo[1]-hi[1])*(lo[0]-hi[0])
    return (u,v) if 0<=u<=w else None,(left,top,right,bottom)


def radial(cam, ref, xy):
    """Độ lệch xuyên tâm và vuông góc. Không tính tại điểm ngay dưới camera."""
    x,y = ref[0]-cam.center[0],ref[1]-cam.center[1]
    stretch = hypot(x,y)
    if stretch < 1e-9:
        return {}
    a,b = xy[0]-ref[0],xy[1]-ref[1]
    return dict(radial=(a*x+b*y)/stretch,transverse=(b*x-a*y)/stretch)


def footprint(box):
    l,t,r,b = audit._rect(box)
    if l>=r or t>=b:
        raise ValueError("Hộp ngoài ảnh")
    w,h = RESOLUTION
    center = (l+r)/2
    return (min(3,int(center*4/w)),min(2,int(b*3/h)),floor(log2((r-l)*(b-t))*.5))


def penalty(box, point, volume):
    data = {}
    if point is not None:
        l,t,r,b = audit._rect(box)
        data["axis"] = hypot((point[0]-(l+r)*.5)/(r-l),(point[1]-(t+b)*.5)/(b-t))
    if volume is not None:
        data["envelope"] = 1-audit._iou(audit._rect(box),audit._rect(volume))
    return data


def errors(obs,cam,truth,other):
    foot,head = retail_geometry.intersection(cam,obs)
    rays = {"adjusted":obs["projected"][:2]}
    if foot:
        rays["foot"] = foot[0]
    if head:
        rays["head"] = head[0]
    def comparison(ref):
        return {k:dist(ref,pt) for k,pt in rays.items()} | penalty(obs["box"],*expected(cam,ref))
    own = comparison(truth)
    for name,pt in rays.items():
        own.update({name+"_"+k:x for k,x in radial(cam,truth,pt).items()})
    flags = {}
    if other is not None:
        rival = comparison(other)
        for k in MEASURES:
            if k in own and k in rival:
                flags[k] = int(own[k]<rival[k])
                flags[k+"_tie"] = int(own[k]==rival[k])
    return own,flags


@dataclass(frozen=True,slots=True)
class Pair:
    tick:int
    keys:tuple
    bins:tuple
    stable:bool
    separate:bool
    third:bool
    values:tuple
    flags:tuple


class Stats:
    def __init__(self):
        self.n = Counter()
        self.residuals = defaultdict(list)

    def add(self,item):
        self.n["pairs"] += 1
        self.n["stable"] += int(item.stable)
        self.n["third"] += int(item.third)
        for values in item.values:
            for k,v in values.items():
                self.residuals[k].append(v)
        for k in MEASURES:
            if all(k in d for d in item.flags):
                self.n[k+"Both"] += int(all(d[k] for d in item.flags))
                self.n[k+"Compared"] += 1
                self.n[k+"Tie"] += int(any(d[k+"_tie"] for d in item.flags))

    def result(self):
        return dict(count=self.n,errors={k:dict(n=len(v),p50=median(v),avg=sum(v)/len(v))
                                       for k,v in self.residuals.items()})


def controls(candidates, targets):
    """Ghép một đối chứng với một mốc. Tách tracklet, ưu tiên mốc gần trong cùng tầng."""
    by_bin = defaultdict(list)
    for c in candidates:
        by_bin[c.bins].append(c)
    used = set()
    for row in targets:
        valid = ((abs(x.tick-row.tick),x.tick,i,x) for i,x in enumerate(by_bin[row.bins])
                 if (x.tick,x.keys) not in used and not set(row.keys).intersection(x.keys))
        best = min(valid,default=None)
        if best is None:
            yield row,None
        else:
            pair = best[-1]
            used.add((pair.tick,pair.keys))
            yield row,pair


def items(records,frames,truth,tags,cameras):
    # Chỉ giữ một khung ảnh nguồn tại mỗi bước. Không ghi mã tham chiếu vào kết quả.
    it = iter(records)
    current = next(it,None)
    for t,(frame,actual,votes) in enumerate(zip(frames,truth,tags,strict=True)):
        people = {p["id"]:(p["x"],p["y"]) for p in actual}
        sources = {(o["camera"],o["local"]):o for o in frame["observations"]}
        cache = {}
        while current and current[0]==t:
            _,keys,kind,a,b,separate = current
            current = next(it,None)
            if kind == "unknown":
                continue
            x,y = (v[:2] for v in keys)
            third = False
            if kind == "different":
                sets = [{z[0] for z,label in votes.items() if label==votes[w] and z[0] not in (x[0],y[0])}
                        for w in (x,y)]
                third = bool(sets[0] & sets[1])
            arrays,flags,bins = [],[],[]
            for z,w in ((x,y),(y,x)):
                who = votes[z]
                competitor = votes[w] if kind=="different" else None
                mark = z,competitor
                if who not in people or (competitor is not None and competitor not in people):
                    raise ValueError("Thiếu vị trí đối chiếu")
                if mark not in cache:
                    cache[mark] = errors(sources[z],cameras[z[0]],people[who],people.get(competitor))
                v,better = cache[mark]
                arrays.append(v)
                flags.append(better)
                bins.append((z[0],*footprint(sources[z]["box"])))
            yield kind,Pair(t,keys,tuple(bins),a==b=="stable",separate,third,tuple(arrays),tuple(flags))
    if current is not None:
        raise ValueError("Dư cặp ngoài đồng hồ")


def summarize(stream):
    controls_pool, wanted = [],[]
    stats = defaultdict(Stats)
    cameras = defaultdict(Stats)
    matched = []
    counts = Counter()
    for kind,item in stream:
        counts[kind] += 1
        stats[kind].add(item)
        if kind == "same":
            controls_pool.append(item)
        else:
            name = "separated" if item.separate else "together"
            stats[name].add(item)
            if not item.separate:
                wanted.append(item)
                stats["stableTogether" if item.stable else "unstableTogether"].add(item)
                stats["thirdTogether" if item.third else "noThirdTogether"].add(item)
        for i,z in enumerate(item.keys):
            b = item.bins[i]
            one = Pair(item.tick,(z,),(b,),item.stable,item.separate,item.third,(item.values[i],),(item.flags[i],))
            for level in (kind,"together" if kind=="different" and not item.separate else None):
                if level:
                    cameras[f"C{z[0]}_{level}"].add(one)
                    cameras[f"C{z[0]}_{b[1]}_{b[2]}_{level}"].add(one)
    for label,control in controls(controls_pool,wanted):
        if control is None:
            stats["unmatched"].add(label)
        else:
            if control.bins!=label.bins or set(control.keys).intersection(label.keys):
                raise ValueError("Sai tầng hoặc tái dùng đoạn")
            matched.append((label.tick,label.keys,control.tick,control.keys))
            stats["matched"].add(label)
            stats["control"].add(control)
    if (stats["control"].n["pairs"]!=stats["matched"].n["pairs"]
            or stats["unmatched"].n["pairs"]+len(matched)!=len(wanted)
            or len(matched)!=len({(t,k) for _,_,t,k in matched})):
        raise ValueError("Lệch mẫu số cặp")
    for k in ("same","different"):
        if (sum(s.n["pairs"] for name,s in cameras.items() if name.endswith("_"+k) and name.count("_")==1)
                != counts[k]*2):
            raise ValueError("Sai mẫu số nguồn")
    return dict(pairs=counts,matchSHA=audit.digest(matched),summary={k:v.result() for k,v in stats.items()},
                cameras={k:v.result() for k,v in cameras.items()})


def run(a01,root,out):
    spec = score.settings()
    pin = audit.d11.PARENT
    refs = runtime.verify(root/"D11R-report.json",INDEX)
    initial = score.validate(a01,root/"K13",pin,"core2")[0]
    if refs["score"]!=spec or refs["driver"]!=runtime.pin(Path(audit.__file__)):
        raise ValueError("Không trùng D11R")
    _,pins,cal = diagnostics.engine.m.read_source()
    cameras = retail_geometry.cameras(cal)
    results = {}
    for key,entry in initial["index"].items():
        reference = refs["results"][key]
        rows = runtime.verify(root/"K13"/key/"stable.json",entry["files"]["stable"]["prediction"])
        local,_,_,meta = score.metric.run.inputs(key)
        if meta!=entry["meta"] or meta["calibration"]!=pins["calibration"].sha256:
            raise ValueError("Sai hiệu chuẩn")
        truth,boxes = score.metric.audit.references(key)
        states,labels = [],[]
        for t,frame in enumerate(boxes):
            tags,qual = {},{}
            for c,candidates in frame.items():
                people,q = audit.ballot_table(local[c][t],candidates)
                tags.update({(c,i):v for i,v in people.items()})
                qual.update({(c,i):v for i,v in q.items()})
            states.append(qual)
            labels.append(tags)
        trace = a01/key/"source.jsonl.gz"
        starts = audit.independent_starts(score.read_before(trace))
        splits,_ = audit.periods(rows,starts)
        series = audit.event_table(rows,starts,labels,states,splits)
        issues = [p for p in series if p[2]=="different" and not p[-1]]
        if (audit.digest(series)!=reference["allSHA"] or audit.digest(issues)!=reference["subsetSHA"]):
            raise ValueError("Sai thành phần cặp")
        report = summarize(items(series,score.read_before(trace),truth,labels,cameras))
        if (report["summary"]["together"]["count"]["pairs"]!=reference["neverSeparate"]
                or any(report["pairs"][kind]!=reference["summary"][kind] for kind in ("same","different"))):
            raise ValueError("Sai mẫu số D11R")
        results[key] = report
        print(key,report["summary"]["together"]["count"],"đối chứng",report["summary"]["matched"]["count"],flush=True)
    if spec!=score.settings() or initial!=score.validate(a01,root/"K13",pin,"core2")[0]:
        raise ValueError("Đổi bộ chấm hoặc nguồn")
    print(runtime.write(out,dict(results=results,index=INDEX,height=HEIGHT,raster=RESOLUTION,release=False,
                                 driver=runtime.pin(Path(__file__)),score=spec,code={m.__name__:runtime.pin(
                                     Path(m.__file__)) for m in (audit,diagnostics,retail_geometry,geometry)})))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
