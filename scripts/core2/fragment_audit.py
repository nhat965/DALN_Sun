"""D24. Tách thất thoát do mã phụ và các lần giao mã trên dữ liệu ghép sàn đã khóa."""
import argparse
from collections import Counter, defaultdict
from itertools import groupby
from math import dist
from pathlib import Path

from . import chain, gate, id_loss, pair_index, runtime, score, source

D20 = "f5a1746dc0b2506392c6ae50fb40b3a04d58357068e81022af912a40bdd959c3"
MAIN = "K14R.stable"


def point(p):
    return p["x"],p["y"]


def labels(p,tags):
    return {tags[z] for z in map(tuple,p["sources"]) if z in tags}


def summarize(actor,trace,rows,owners,votes,starts,hz,offset):
    """Mã thứ tự chỉ dùng trong cùng một quỹ đạo. Không xuất nhãn gốc."""
    groups = defaultdict(list)
    for t,gid in trace.items():
        groups[gid].append(t)
    order = sorted(groups,key=lambda g:(-len(groups[g]),groups[g][0]))
    if not order:
        return dict(primary=0,loss=0,parts=[],events=[],count={},strata={})
    rank = {g:j for j,g in enumerate(order,1)}
    main = order[0]
    counts,strata = Counter(),Counter()
    parts = []
    for gid in order[1:]:
        ticks = groups[gid]
        profile = Counter()
        profile["matched"] = len(ticks)
        profile["otherHits"] = sum(d[gid]!=actor for d in owners if gid in d)
        profile["coexistAny"] = sum(gid in f and main in f for f in rows)
        profile["bothMatched"] = sum(gid in d and main in d for d in owners)
        for t in ticks:
            f = rows[t]
            alt = labels(f[gid],votes[t])
            if main not in f:
                profile["mainAbsent"] += 1
                continue
            profile["withMain"] += 1
            profile["mainUsesOther"] += int(main in owners[t])
            profile["near"] += int(dist(point(f[gid]),point(f[main]))<=.5)
            prim = labels(f[main],votes[t])
            profile["bothVote"] += int(actor in prim and actor in alt)
            profile["mainOtherVote"] += int(bool(prim-{actor}))
            profile["mainUnvoted"] += int(not prim)
        if profile["mainAbsent"]+profile["withMain"]!=len(ticks):
            raise ValueError("Mất mốc phụ")
        counts.update({k:profile[k] for k in ("matched","withMain","mainAbsent","near","bothVote",
                                             "mainOtherVote","mainUnvoted","mainUsesOther")})
        strata["underSecond" if len(ticks)<hz else "underWindow" if len(ticks)<10*hz else "long"] += len(ticks)
        if not profile["coexistAny"]:
            counts["neverOverlap"] += len(ticks)
        if not profile["otherHits"]:
            counts["uncontested"] += len(ticks)
        parts.append(dict(rank=rank[gid],start=ticks[0]+offset,last=ticks[-1]+offset,counts=profile))
    runs = [(gid,list(r)) for gid,r in groupby(trace,key=trace.get)]
    events = []
    def seen(t,gid):
        return {(*s,starts[t][s]) for s in map(tuple,rows[t][gid]["sources"])}
    for (first,a),(second,b) in zip(runs,runs[1:]):
        u,v = a[-1],b[0]
        x,y = rows[u][first], rows[v][second]
        common = sorted(z[0] for z in seen(u,first)&seen(v,second))
        events.append(dict(leftRank=rank[first],rightRank=rank[second],last=u+offset,start=v+offset,
                           gap=v-u-1,previous=len(a),following=len(b),
                           span=b[-1]-v+1,distance=dist(point(x),point(y)),sharedCameras=common,
                           oldStillActive=first in rows[v],newAlreadyActive=second in rows[u],
                           votesBefore=len(labels(x,votes[u])),votesAfter=len(labels(y,votes[v])),
                           otherVote=bool((labels(x,votes[u])|labels(y,votes[v]))-{actor})))
        counts["gap" if v>u+1 else "switches"] += 1
    loss = len(trace)-len(groups[main])
    if loss!=counts["matched"] or loss!=strata.total():
        raise ValueError("Thiếu phân đoạn")
    return dict(primary=len(groups[main]),loss=loss,parts=parts,events=events,count=counts,strata=strata)


def diagnose(rows,inputs,starts,ref,metrics):
    meta,truth,_,tags = inputs
    actors = sorted({p["id"] for row in truth for p in row})
    traces = {a:{} for a in actors}
    people,positions,owners = {},[],[]
    for t,(row,actual) in enumerate(zip(rows,truth,strict=True)):
        position = {p["id"]:p for p in row}
        if len(position)!=len(row):
            raise ValueError("Mã trùng trong khung")
        owner = {row[j]["id"]:a for j,a in score.metric.audit.matches(row,actual,t).items()}
        if len(set(owner.values()))!=len(owner):
            raise ValueError("Ghép trùng người")
        for g,a in owner.items():
            traces[a][t] = g
        positions.append(position)
        owners.append(owner)
    total,strata = Counter(),Counter()
    for actor,person,performance in zip(actors,ref["people"],metrics["trajectories"],strict=True):
        summary = summarize(actor,traces[actor],positions,owners,tags,starts,meta["fps"],meta["start"])
        name = person["trajectory"]
        if (summary["primary"]+summary["loss"]!=person["matches"] or summary["loss"]!=person["fragmentLoss"]
                or summary["count"].get("switches",0)!=person["events"].get("switches",0)
                or summary["count"].get("gap",0)!=performance.get("changesAfterGap",0)):
            raise ValueError("Sai tổng theo người "+name)
        people[name] = summary
        total.update(summary["count"])
        strata.update(summary["strata"])
    if (total["matched"]!=ref["assignment"]["fragments"] or total["switches"]!=ref["events"]["switches"]
            or total["gap"]!=metrics["metrics"]["changesAfterGap"]):
        raise ValueError("Khác đối chứng")
    return dict(count=total,strata=strata,people=people)


def inputs(a01,root):
    ref = runtime.verify(root/"D20-report.json",D20)
    name,pin,arm = chain.CONTROLS["offline"]
    seal = runtime.verify(root/name/"seal.json",pin)
    base = runtime.verify(root/(name+"-score-metrics.json"),ref["config"][name]["pin"])
    spec = score.settings()
    if (name+"."+arm!=MAIN or base["config"]!=ref["scorer"] or ref["scorer"]!=spec
            or ref["trace"]!=source.TRACE or seal["config"]["release"] is not False or base["seal"]!=pin
            or ref["release"] is not False or base["release"] is not False):
        raise ValueError("Sai nguồn phiên")
    records = score.audit.checked(a01)["index"]
    if records.keys()!=gate.REFERENCES.keys() or records.keys()!=seal["index"].keys():
        raise ValueError("Thiếu phiên")
    for k,v in seal["index"].items():
        if records[k]["trace"]!=v["input"] or records[k]["meta"]!=v["meta"]:
            raise ValueError("Đổi đầu vào")
    return ref,seal,base,name,arm


def run(a01,root,out):
    frozen = inputs(a01,root)
    ref,seal,base,name,arm = frozen
    def config():
        return dict(parent=D20,driver=runtime.pin(Path(__file__)),
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in (id_loss,pair_index,chain)})
    stamp = config()
    results = {}
    for k,item in seal["index"].items():
        rows = runtime.verify(root/name/k/(arm+".json"),item["files"][arm]["prediction"])
        target = score.metric.cohort(k)
        prior = ref["results"][k][MAIN]
        table = base["results"][k][arm]
        if target[0]!=item["meta"] or prior!=id_loss.diagnose(rows,target,table["metrics"]):
            raise ValueError("Khác bộ đo D20")
        starts = pair_index.independent_starts(score.read_before(a01/k/"source.jsonl.gz"))
        result = diagnose(rows,target,starts,prior,table)
        results[k] = result
        print(k,result["count"],result["strata"],flush=True)
    if frozen!=inputs(a01,root) or stamp!=config():
        raise ValueError("Đổi mã hoặc hiện vật")
    print(runtime.write(out,dict(config=stamp,release=False,results=results)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for field in ("a01","root","out"):
        p.add_argument(field,type=Path)
    run(**vars(p.parse_args()))
