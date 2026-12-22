"""D13R. Kiểm tra nguồn–phiếu và sai số theo nguồn duy nhất sau khi khóa đầu ra."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path

from . import adjustment_audit as d13, diagnostics, pair_index, ray_audit as ray, retail_geometry, runtime, score

D13 = "0cec4eefbdb1fa3e5ff56cf4a2d0dfb878ec498d6758c6d35b507022863113ca"


def vote_sha(key,starts,votes,quality,truth):
    """Gắn từng phiếu với nguồn, thời điểm, người tham chiếu và sàn. Chỉ ghi băm cả phiên."""
    def rows():
        for t,(tracks,tags,states,refs) in enumerate(zip(starts,votes,quality,truth,strict=True)):
            locations = {p["id"]:(p["x"],p["y"]) for p in refs}
            if len(locations)!=len(refs) or tags.keys()!=states.keys() or tags.keys()-tracks.keys():
                raise ValueError("Sai khóa phiếu")
            entries = []
            for z,start in sorted(tracks.items()):
                who = tags.get(z)
                pt = None if who is None else locations[who]
                entries.append((z,start,who,states.get(z),pt))
            yield key,t,entries,sorted(locations.items())
    return pair_index.digest(rows())


def reconcile(key,starts,truth,expected,votes,states,independent):
    for t,(a,b,c,d) in enumerate(zip(expected,votes,states,independent,strict=True)):
        if a!=b or c!=d:
            raise ValueError(f"Khác phiếu tại mốc {t}")
    x = vote_sha(key,starts,votes,states,truth)
    if x!=vote_sha(key,starts,expected,independent,truth):
        raise ValueError("Dấu băm phiếu sai")
    return x


def add_unique(stats,seen,level,token,points,kind,camera,pt):
    if (level,token) not in seen:
        seen.add((level,token))
        for label in (level,level+"/"+kind,level+"/C"+str(token[0])+"/"+kind):
            stats[label].add(points,kind,camera,pt,None)


def detail(events,stream,truth,votes,cams,rig):
    unique = defaultdict(d13.Stats)
    tracks, counts = {},defaultdict(Counter)
    it = iter(events)
    row = next(it,None)
    for i,(record,refs,tags) in enumerate(zip(stream,truth,votes,strict=True)):
        positions = {p["id"]:(p["x"],p["y"]) for p in refs}
        observations = {(q["camera"],q["local"]):q for q in record["observations"]}
        memory,cache = set(),{}
        while row and row[0]==i:
            _,segments,category,_,_,separated = row
            row = next(it,None)
            if category=="unknown":
                continue
            same = category=="same"
            name = "same" if same else "separated" if separated else "together"
            a,b = [k[:2] for k in segments]
            labels,items = [],[]
            for z,w in ((a,b),(b,a)):
                if z not in cache:
                    cache[z] = d13.coordinates(observations[z],record,cams,rig)
                points,kind = cache[z]
                pt = positions[tags[z]]
                spec = z,points,kind,cams[z[0]],pt
                items.append(spec)
                add_unique(unique,memory,name,*spec)
                if not same:
                    rival = positions[tags[w]]
                    labels.append("".join(d13.classification(p,pt,rival) for p in points))
            status = "same" if same else d13.compose(*labels)
            counts[name][status] += 1
            if not same and status[0]=="1" and status[-1]=="0":
                for spec in items:
                    add_unique(unique,memory,name+"/loss",*spec)
            key = name,segments
            if key not in tracks:
                tracks[key] = dict(status=name,cameras=[z[0] for z in segments],types=Counter(),
                                   ticks=0,first=i,last=-2,runs=0)
            group = tracks[key]
            if group["last"]>=i:
                raise ValueError("Lặp cặp trong khung")
            group["runs"] += int(group["last"]!=i-1)
            group["last"] = i
            group["ticks"] += 1
            group["types"][status] += 1
    if row is not None:
        raise ValueError("Khung thừa")
    every = [dict(z,ordinal=i+1) for i,z in enumerate(tracks.values())]
    for name,values in counts.items():
        if sum((g["types"] for g in every if g["status"]==name),Counter())!=values:
            raise ValueError("Không khép tổng theo đoạn")
    return dict(unique={k:v.result() for k,v in unique.items()},pairs=counts,segments=every)


def session(a01,root,key,entry,refs,old12,old13,cams,cal):
    local,rig,_,meta = score.metric.run.inputs(key)
    rows = runtime.verify(root/"K13"/key/"stable.json",entry["files"]["stable"]["prediction"])
    truth,boxes = score.metric.audit.references(key)
    expected = score.metric.alignment.reciprocal(local,boxes,score.metric.audit.votes(local,boxes))
    states,_ = pair_index.d11.robustness(local,boxes,expected)
    votes,independent = pair_index.verify_votes(local,boxes,expected,states)
    if meta!=entry["meta"] or meta["calibration"]!=cal:
        raise ValueError("Sai miền")
    path = a01/key/"source.jsonl.gz"
    starts = pair_index.independent_starts(score.read_before(path))
    digest = reconcile(key,starts,truth,expected,votes,states,independent)
    split,_ = pair_index.periods(rows,starts)
    events = pair_index.event_table(rows,starts,votes,independent,split)
    issues = [p for p in events if p[2]=="different" and not p[-1]]
    if pair_index.digest(events)!=refs["allSHA"] or pair_index.digest(issues)!=refs["subsetSHA"]:
        raise ValueError("Sai thời điểm")
    twelve = ray.summarize(ray.items(events,score.read_before(path),truth,votes,cams))
    thirteen = d13.audit(events,score.read_before(path),truth,votes,cams,rig)
    if old12!=twelve or old13!=thirteen:
        raise ValueError("Sai chẩn đoán trước đây")
    data = detail(events,score.read_before(path),truth,votes,cams,rig)
    for name in ("same","separated","together"):
        if data["unique"][name]!=thirteen["summary"][name+"/unique"]:
            raise ValueError("Sai nguồn duy nhất")
        x = data["pairs"][name]
        if (x.total()!=thirteen["pairs"][name]["n"] or
                (name!="same" and dict(x,n=x.total())!=thirteen["pairs"][name])):
            raise ValueError("Lệch số cặp")
    data.update(votesSHA=digest,subsetSHA=refs["subsetSHA"],unchanged=["D12","D13"])
    return data


def run(a01,root,out):
    parent = pair_index.d11.PARENT
    index = score.validate(a01,root/"K13",parent,"core2")[0]
    pins = dict(D11R=ray.INDEX,D12=d13.SOURCE,D13=D13)
    spec = score.settings()
    prior = [runtime.verify(root/(n+"-report.json"),sha) for n,sha in pins.items()]
    if (any(x["score"]!=spec for x in prior)
            or any(x["driver"]!=runtime.pin(Path(m.__file__)) for x,m in zip(prior,(pair_index,ray,d13),strict=True))):
        raise ValueError("Đổi mã trước kiểm")
    _,stamps,cal = diagnostics.engine.m.read_source()
    cams = retail_geometry.cameras(cal)
    results = {}
    for key,item in index["index"].items():
        values = session(a01,root,key,item,*(v["results"][key] for v in prior),cams,stamps["calibration"].sha256)
        print(key,values["votesSHA"],len(values["segments"]),values["unique"]["same/inferred_head"]["count"],flush=True)
        results[key] = values
    if spec!=score.settings() or index!=score.validate(a01,root/"K13",parent,"core2")[0]:
        raise ValueError("Đổi đầu vào")
    print(runtime.write(out,dict(score=spec,prior=pins,parent=parent,driver=runtime.pin(Path(__file__)),
          code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                (pair_index,pair_index.d11,ray,d13,diagnostics,retail_geometry)},results=results,release=False)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
