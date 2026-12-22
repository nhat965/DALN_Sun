"""D13. Hiệu ứng riêng của giả thuyết chân từ đỉnh hộp và của độ dời sau mạng."""
import argparse
from collections import Counter,defaultdict
from math import dist
from pathlib import Path
from statistics import median

from . import diagnostics, score, runtime, pair_index, ray_audit as ray, retail_geometry

SOURCE = "49b250ed6125fde8ebcea358046df6bf4438531ffa7a43b3c5ed55c0363b93e3"
STEPS = ("foot","beforeNet","adjusted")


def classification(pt, positive, negative):
    a,b = dist(pt,positive),dist(pt,negative)
    return "1" if a<b else "0" if a>b else "="


def coordinates(obs,frame,cams,rig):
    c = obs["camera"]
    group = frame["groups"][obs["group"]]
    _,reason,base,_,_ = diagnostics.disposition(rig[c],cams[c],obs,group)
    if reason not in ("foot","inferred_head","clipped_head") or base is None:
        raise ValueError("Nguồn sai miền")
    points = (obs["foot"],base,tuple(obs["projected"][:2]))
    if (reason=="foot") != (dist(points[0],points[1])<1e-8):
        raise ValueError("Phép đổi chân không khớp")
    return points,reason


class Stats:
    def __init__(self):
        self.flags = Counter()
        self.errors = defaultdict(list)

    def add(self,points,kind,cam,truth,negative):
        self.flags["n"] += 1
        self.flags[kind] += 1
        labels = "" if negative is None else "".join(classification(pt,truth,negative) for pt in points)
        if labels:
            self.flags[labels] += 1
        for name,pt in zip(STEPS,points,strict=True):
            self.errors[name].append(dist(pt,truth))
            values = ray.radial(cam,truth,pt)
            for k,d in values.items():
                self.errors[name+"_"+k].append(float(d))
        return labels

    def result(self):
        return dict(count=self.flags,errors={k:dict(n=len(v),p50=median(v),mean=sum(v)/len(v))
                                            for k,v in self.errors.items()})


def compose(a,b):
    if not a and not b:
        return None
    if len(a)!=3 or len(b)!=3:
        raise ValueError("Thiếu bước")
    return "".join("1" if u==v=="1" else "0" if "0" in (u,v) else "="
                   for u,v in zip(a,b,strict=True))


def audit(events, stream, truth, votes, cams, rig):
    stats, counts, tracks = defaultdict(Stats),defaultdict(Counter),defaultdict(Counter)
    it = iter(events)
    event = next(it,None)
    for t,(frame,positions,tags) in enumerate(zip(stream,truth,votes,strict=True)):
        current = {(p["camera"],p["local"]):p for p in frame["observations"]}
        refs = {p["id"]:(p["x"],p["y"]) for p in positions}
        cache, used = {},set()
        while event and event[0]==t:
            _,segments,category,a,b,separated = event
            event = next(it,None)
            if category=="unknown":
                continue
            same = category=="same"
            level = "same" if same else "separated" if separated else "together"
            keys = [tuple(v[:2]) for v in segments]
            pair = "-".join(str(z[0]) for z in keys)
            states = []
            for z,w in zip(keys,keys[::-1],strict=True):
                if z not in cache:
                    cache[z] = coordinates(current[z],frame,cams,rig)
                points,kind = cache[z]
                actual = refs[tags[z]]
                rival = None if same else refs[tags[w]]
                values = points,kind,cams[z[0]],actual,rival
                states.append(stats[level].add(*values))
                stats[f"{level}/C{z[0]}"].add(*values)
                stats[f"{level}/{kind}"].add(*values)
                if not same:
                    stats[f"{level}/{pair}/C{z[0]}"].add(*values)
                    if a==b=="stable":
                        stats[level+"/stable"].add(*values)
                if (level,z) not in used:
                    # Đếm một lần mỗi nguồn trong từng tầng khi thống kê sai số.
                    stats[f"{level}/unique"].add(points,kind,cams[z[0]],actual,None)
                    used.add((level,z))
            relation = compose(*states)
            counts[level]["n"] += 1
            if relation:
                counts[level][relation] += 1
                counts[level+"/"+pair][relation] += 1
                tracks[level,segments][relation] += 1
    if event is not None:
        raise ValueError("Cặp ngoài phiên")
    for name in ("same","separated","together"):
        if stats[name].flags["n"] != 2*counts[name]["n"]:
            raise ValueError("Thiếu nguồn")
    leaders = [dict(status=k[0],cameras=[z[0] for z in k[1]],ticks=n.total(),types=n)
               for k,n in sorted(tracks.items(),key=lambda x:-x[1].total())[:20]]
    return dict(pairs=counts,segments=leaders,summary={k:v.result() for k,v in stats.items()})


def run(a01,root,out):
    prior = runtime.verify(root/"D12-report.json",SOURCE)
    lock = runtime.verify(root/"D11R-report.json",ray.INDEX)
    start,_ = score.validate(a01,root/"K13",pair_index.d11.PARENT,"core2")
    spec = score.settings()
    if spec!=lock["score"] or prior["score"]!=spec or prior["driver"]!=runtime.pin(Path(ray.__file__)):
        raise ValueError("Khác D12")
    _,pins,cal = diagnostics.engine.m.read_source()
    cams = retail_geometry.cameras(cal)
    results = {}
    for key,entry in start["index"].items():
        local,rig,_,meta = score.metric.run.inputs(key)
        if meta!=entry["meta"] or meta["calibration"]!=pins["calibration"].sha256:
            raise ValueError("Sai đồng hồ hoặc hiệu chuẩn")
        rows = runtime.verify(root/"K13"/key/"stable.json",entry["files"]["stable"]["prediction"])
        truth,boxes = score.metric.audit.references(key)
        quality,tags = [],[]
        for t,frame in enumerate(boxes):
            voters,state = {},{}
            for c,actual in frame.items():
                known,flags = pair_index.ballot_table(local[c][t],actual)
                voters.update({(c,i):v for i,v in known.items()})
                state.update({(c,i):v for i,v in flags.items()})
            tags.append(voters)
            quality.append(state)
        path = a01/key/"source.jsonl.gz"
        clock = pair_index.independent_starts(score.read_before(path))
        splits,_ = pair_index.periods(rows,clock)
        events = pair_index.event_table(rows,clock,tags,quality,splits)
        if (pair_index.digest(events)!=lock["results"][key]["allSHA"]
                or pair_index.digest(q for q in events if q[2]=="different" and not q[-1])
                !=lock["results"][key]["subsetSHA"]):
            raise ValueError("Thay tập cặp")
        item = audit(events,score.read_before(path),truth,tags,cams,rig)
        for level in ("together","separated","same"):
            control = prior["results"][key]["summary"][level]["count"]
            sample = item["pairs"][level]
            if control["pairs"]!=sample["n"]:
                raise ValueError("Lệch tổng")
            if level!="same":
                for i,name in ((0,"foot"),(2,"adjusted")):
                    if sum(v for k,v in sample.items() if k!="n" and k[i]=="1")!=control[name+"Both"]:
                        raise ValueError("Sai hiệu ứng")
        print(key,item["pairs"]["together"],item["summary"]["together"]["count"],flush=True)
        results[key] = item
    if start!=score.validate(a01,root/"K13",pair_index.d11.PARENT,"core2")[0] or score.settings()!=spec:
        raise ValueError("Đổi bộ chấm")
    print(runtime.write(out,dict(results=results,prior=SOURCE,index=ray.INDEX,release=False,score=spec,
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in (diagnostics,pair_index,ray,retail_geometry)},
                driver=runtime.pin(Path(__file__)))))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
