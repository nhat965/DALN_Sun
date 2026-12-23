"""EXT-D9. Phân bổ IDTP và độ bền trên hai góc trong cùng sảnh CITIC."""
import argparse
from collections import Counter
from pathlib import Path
from time import perf_counter

from . import runtime,transfer_factors as factors,transfer_check as qa

POLICY = qa.REPORT/"EXTERNAL_HALL_PROTOCOL.md"
ARMS = ("duel","fixed","K01R","K14R","K19")
TESTS = {"Y9":(0,0),"YX":(0,0),"noSeg":(None,0),"noWide":(0,None),
         "lateSeg1":(1,0),"lateWide1":(0,1),"lateSeg5":(5,0),"lateWide5":(0,5)}


def delay(stream,offset):
    local,links = stream
    n = len(local)
    if len(links)!=n or not n or (offset is not None and (type(offset) is not int or not 0<=offset<n)):
        raise ValueError("Độ trễ hoặc kích thước luồng không hợp lệ")
    lag = n if offset is None else offset
    return ([[] for _ in range(lag)]+local[:n-lag],[{} for _ in range(lag)]+links[:n-lag])


def allocation(a,b):
    """Tối đa hóa tổng hỗ trợ cho hai người với hai cột khác nhau hoặc để trống."""
    rows = [(x+y,x,y) for i,x in [(None,0),*a.items()] for j,y in [(None,0),*b.items()]
            if i is None or i!=j]
    best = max(r[0] for r in rows)
    possible = {(x,y) for total,x,y in rows if total==best}
    limits = [(min(v[k] for v in possible),max(v[k] for v in possible)) for k in (0,1)]
    return best,limits


def assess(row,truth,inside,where,scoring,people):
    view = [[p for p in frame if inside(p)] for frame in row]
    official = scoring.scoring.d.transfer.r.ev.e.metrics(truth,view)
    m = official["matching"]["0.5"]
    keys = ("reference","tp","fn","adjacent","switches","gap","changesAfterGap",
            "segOnly","wideOnly","dual","inOverlap","matchedInOverlap","twoPeople","matchedWhenTwo")
    actors = {p:Counter(dict.fromkeys(keys,0)) for p in people}
    support = {p:Counter() for p in people}
    prior = {}
    dual = sum(len(p["sources"])==2 for f in view for p in f)
    for t,(frame,labels) in enumerate(zip(view,truth,strict=True)):
        hits = scoring.core30_train.matches(frame,labels,t)
        ref = {p["id"]:p for p in labels}
        qa.check(len(ref)==len(labels) and len(set(hits.values()))==len(hits),"Mơ hồ nhãn sàn")
        for person,pos in ref.items():
            stat = actors[person]
            stat["reference"] += 1
            stat["inOverlap"] += int(where(pos)==2)
            stat["twoPeople"] += int(len(ref)>1)
        for j,person in hits.items():
            key = frame[j]["id"]
            stat = actors[person]
            stat["tp"] += 1
            stat["matchedInOverlap"] += int(where(ref[person])==2)
            stat["matchedWhenTwo"] += int(len(ref)>1)
            sources = tuple(sorted(c for c,k in frame[j]["sources"]))
            stat[{(1,):"segOnly",(2,):"wideOnly",(1,2):"dual"}[sources]] += 1
            support[person][key] += 1
            if person in prior:
                u,old = prior[person]
                stat["adjacent" if u==t-1 else "gap"] += 1
                stat["switches" if u==t-1 else "changesAfterGap"] += int(key!=old)
            prior[person] = t,key
    qa.check(len(people)==2,"Khác số người CITIC")
    score,ranges = allocation(*support.values())
    for a,interval in zip(actors.values(),ranges,strict=True):
        a.update(dict(fn=a["reference"]-a["tp"],minIDTP=interval[0],maxIDTP=interval[1]))
        qa.check(a["segOnly"]+a["wideOnly"]+a["dual"]==a["tp"],"Lệch nguồn")
    for k in ("tp","switches","adjacent","changesAfterGap"):
        qa.check(sum(z[k] for z in actors.values())==m[k],"Sai tổng "+k)
    qa.check(m["idtp"]==score and sum(z["reference"] for z in actors.values())==official["reference"]
             and sum(z["fn"] for z in actors.values())==official["reference"]-m["tp"],"Lệch nghiệm")
    return dict(idf1=m["idf1"],idtp=score,reference=official["reference"],predicted=official["predicted"],
                tp=m["tp"],fp=official["predicted"]-m["tp"],fn=official["reference"]-m["tp"],
                switches=m["switches"],changesAfterGap=m["changesAfterGap"],dual=dual,
                matchedDual=sum(x["dual"] for x in actors.values()),
                people=dict(zip(("A","B"),actors.values(),strict=True)))


def run(root,out):
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts.g04_history_latency import peak_bytes
    base,_,pin,old = factors.BASE["citic"]
    parent = runtime.verify(root/base/"seal.json",pin)
    qa.check(video.HALL.cams==["HallSeg","HallWide"] and video.HALL.ticks==4087,"Sai thứ tự camera")
    def config():
        extra = (qa,trace,factors,video,video.capture,video.citic,video.real,video.HALL)
        return dict(pipeline=trace.scoring.config(Path(__file__),"citic",extra),policy=runtime.pin(POLICY),
                    parent=pin,seed=22012,tests=TESTS,release=False)
    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    start = perf_counter()
    rows,info,pins = {},{},{}
    with factors.source(root,"citic",engine,parent) as inputs:
        streams = inputs[1]
        previous = video.prior_hall()
        for name,offsets in TESTS.items():
            src = previous if name=="YX" else streams
            current = {c:delay(src[c],lag) for c,lag in enumerate(offsets,1)}
            seq,meta,_ = video.hall(current,"CITIC-"+name)
            if name in ("Y9","YX"):
                trace.scoring.verify(seq,parent["predictions"]["CITIC-"+name])
            rows[name] = {a:seq[a] for a in ARMS}
            pins[name] = trace.scoring.pins(rows[name])
            info[name] = meta["cameras"]
            for c,lag in enumerate(offsets,1):
                size = 0 if lag is None else video.HALL.ticks-lag
                qa.check(info[name][str(c)]["observed"]==sum(map(len,src[c][0][:size])),"Thay số nguồn")
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=pins,counts=info,release=False))
    print("Đã khóa",seal,flush=True)
    inside,truth = video.roi_and_labels()
    rig = video.rig_hall()
    def where(p):
        return sum(video.HALL.cv.pointPolygonTest(cam.polygon,(p["x"],p["y"]),False)>=0 for cam in rig.values())
    people = sorted({p["id"] for f in truth for p in f})
    original = runtime.verify(root/base/"metrics.json",old)
    scores = {}
    for name,seq in rows.items():
        scores[name] = {a:assess(series,truth,inside,where,trace.scoring,people) for a,series in seq.items()}
        trace.scoring.verify(seq,pins[name])
        if name in ("Y9","YX"):
            for a,m in scores[name].items():
                prior = original["scores"]["CITIC-"+name][a]
                qa.check(all(prior[k]==m[k] for k in ("idf1","idtp","reference","predicted","tp","fp","fn",
                                                       "switches","changesAfterGap")),"Sai X02 "+a)
        print(name,[(a,m["idtp"],m["switches"]) for a,m in scores[name].items()],flush=True)
    qa.check(config()==cfg and runtime.pin(out/"seal.json")==seal,"Thay mã hoặc dữ liệu")
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-start))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
