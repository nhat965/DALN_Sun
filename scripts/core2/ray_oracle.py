"""O09. Cận sai số vị trí trên đoạn khả dụng, chỉ xuất số tổng hợp, không gọi bộ gán."""
import argparse
from collections import Counter, defaultdict
from math import dist, ceil
from pathlib import Path
from statistics import median

from . import score, source, runtime, linked_project, diagnostics
from packages.core2 import projection

MODES = ("adjusted","visible","midpoint","bestEndpoint","bestSegment")
PARENT = "511b0e756d19259bc9b01e68de3934c3586e19b363de64b5f43ec7bb14860476"


def point(a,b,w):
    return tuple(x+w*(y-x) for x,y in zip(a,b,strict=True))


def options(q,truth):
    a,b = q.adjusted,q.visible if q.reason==projection.SWAP else q.adjusted
    x,y = b[0]-a[0],b[1]-a[1]
    denom = x*x+y*y
    w = max(0.,min(1.,((truth[0]-a[0])*x+(truth[1]-a[1])*y)/denom)) if denom else 0.
    result = a,b,point(a,b,.5),a if dist(a,truth)<=dist(b,truth) else b,point(a,b,w)
    if dist(result[-1],truth)>min(dist(p,truth) for p in result[:-1])+1.e-10:
        raise ValueError("Cận hình học sai")
    return result


def summarize(series):
    if not series:
        return None
    return dict(n=len(series),p50=median(series),mean=sum(series)/len(series),
                p95=sorted(series)[ceil(.95*len(series))-1],inside=sum(x<=.5 for x in series))


def assess(frame,choices,refs,tags,who,errors,mode_names=MODES):
    if len(set(mode_names))!=len(mode_names):
        raise ValueError("Lặp phép đo")
    pts = {}
    for o,q in zip(frame,choices,strict=True):
        z = o.sample.token
        if z in pts:
            raise ValueError("Lặp quan sát")
        if z not in tags or o.sample.xy is None:
            continue
        target = refs[tags[z]]
        pts[z] = options(q,target),q.reason==projection.SWAP,target
    for z,(estimates,changed,target) in pts.items():
        same = [p for k,(p,_,_) in pts.items() if k[0]!=z[0] and tags[k]==tags[z]]
        rival = [p for k,(p,_,_) in pts.items() if k[0]!=z[0] and tags[k]!=tags[z]]
        for i,(name,value) in enumerate(zip(mode_names,estimates,strict=True)):
            delta = dist(value,target)
            fields = ["all","C"+str(z[0]),who[tags[z]]]
            if changed:
                fields.extend(("eligible","eligible/C"+str(z[0]),"eligible/"+who[tags[z]]))
            for field in fields:
                errors[field][name].append(delta)
            a = min((dist(value,p[i]) for p in same),default=None)
            b = min((dist(value,p[i]) for p in rival),default=None)
            for scope in (("all","eligible") if changed else ("all",)):
                for field,x in (("nearestSame",a),("nearestOther",b)):
                    if x is not None:
                        errors[scope+"/"+field][name].append(x)
                if a is not None and b is not None:
                    errors[scope+"/separation"][name].append(b-a)


def session(a01,root,key,item,proof,scope,cams):
    meta,truth,_,votes = score.metric.cohort(key)
    if meta!=item["meta"]:
        raise ValueError("Sai phiên")
    ids = sorted({p["id"] for row in truth for p in row})
    who = {i:f"P{k+1:02d}" for k,i in enumerate(ids)}
    batches = (x for x,_ in source.stream(a01,key,item,scope,cams))
    stream = linked_project.read(root,key,proof,scope,batches)
    errors = defaultdict(lambda:defaultdict(list))
    expected = Counter()
    for (frame,choices),refs,tags in zip(stream,truth,votes,strict=True):
        for o,q in zip(frame,choices,strict=True):
            if o.sample.xy is not None and o.sample.token in tags:
                expected["all"] += 1
                expected["eligible"] += int(q.reason==projection.SWAP)
        assess(frame,choices,{p["id"]:(p["x"],p["y"]) for p in refs},tags,who,errors)
    result = {}
    for field,values in errors.items():
        if set(values)!=set(MODES) or len(set(map(len,values.values())))!=1:
            raise ValueError("Sai mẫu số")
        if field in expected and len(values["adjusted"])!=expected[field]:
            raise ValueError("Thiếu quan sát")
        if field.endswith("/separation"):
            result[field] = {k:dict(n=len(v),positive=sum(x>0 for x in v),
                                    ties=sum(x==0 for x in v),p50=median(v)) for k,v in values.items()}
        else:
            result[field] = {k:summarize(v) for k,v in values.items()}
    for level in ("all","eligible"):
        n = result[level]["adjusted"]["n"]
        prefix = "" if level=="all" else level+"/"
        for mark in ("C","P"):
            if sum(v["adjusted"]["n"] for k,v in result.items() if k.startswith(prefix+mark))!=n:
                raise ValueError("Sai tổng theo góc hoặc đường")
    return result


def run(a01,root,out):
    spec = score.settings()
    index,info = linked_project.inputs(a01,root/"P02",PARENT)
    _,stamps,cal = diagnostics.engine.m.read_source()
    results = {}
    for key,item in index.items():
        scope,cams = source.profile(key,item,cal,stamps["calibration"].sha256)
        results[key] = session(a01,root/"P02",key,item,info["index"][key],scope,cams)
        v = results[key]["eligible"]
        print(key,v["adjusted"]["n"],[round(v[m]["mean"],5) for m in MODES],flush=True)
    if spec!=score.settings() or (index,info)!=linked_project.inputs(a01,root/"P02",PARENT):
        raise ValueError("Đổi dữ liệu hoặc bộ chấm")
    print(runtime.write(out,dict(oracle=True,release=False,driver=runtime.pin(Path(__file__)),
                                 prior=PARENT,score=spec,results=results)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    run(**vars(p.parse_args()))
