"""D17. Khả năng phân biệt của tia ảnh trên cùng tập cặp đã giữ ở K01R."""
import argparse
from collections import defaultdict
from itertools import combinations, groupby
from math import isfinite
from pathlib import Path

from packages.core2 import axes
from . import score, source, legacy, runtime, pair_proof, pair_index, intervals, ray_audit
from . import pair_changes, graph_oracle, factorial


def stats(entries):
    """Các hàng là điểm bất đồng, nhãn mâu thuẫn, cờ kéo dài. AUC có nửa phiếu cho hòa."""
    ordered = sorted(entries, key=lambda q: -q[0])
    n = len(ordered)
    pos = sum(y for _,y,_ in ordered)
    bad = sum(z for _,_,z in ordered)
    if any(not isfinite(x) or x<0 or type(y) is not bool or type(z) is not bool or z and not y
           for x,y,z in ordered):
        raise ValueError("Hàng chấm sai")
    seen = mass = twice = 0
    top = persistent = 0.
    for _, group in groupby(ordered, key=lambda q:q[0]):
        block = list(group)
        hits = sum(y for _,y,_ in block)
        selected = min(len(block), max(0.,n/10-mass))/len(block)
        top += selected*hits
        persistent += selected*sum(z for _,_,z in block)
        twice += (2*seen+hits)*(len(block)-hits)
        seen += hits
        mass += len(block)
    return dict(n=n, fp=pos, never=bad, auc=twice/(2*pos*(n-pos)) if 0<pos<n else None,
                hit10=top, precision10=top/(n/10) if n else None, recall10=top/pos if pos else None,
                never10=persistent, neverRecall10=persistent/bad if bad else None)


def rollup(events):
    out = {}
    baseline = stats([(f["current"],y,z) for f,y,z in events])
    for j in axes.MEASURES:
        subset = [(v,y,z) for v,y,z in events if v[j] is not None]
        value = stats([(f[j],y,z) for f,y,z in subset])
        ref = baseline if len(subset)==len(events) else stats([(f["current"],y,z) for f,y,z in subset])
        if any(value[k]!=ref[k] for k in ("n","fp","never")):
            raise ValueError("Khác mẫu")
        ok = bool(value["auc"] is not None and value["auc"]>=.65 and value["auc"]>ref["auc"]
                  and value["n"]*10>=9*len(events))
        out[j] = dict(test=value, reference=ref, missing=len(events)-len(subset), meets=ok)
    return out


def session(a01, root, k, entry, source_lock, counts, verified, cal, spec):
    base = runtime.verify(root/"K01R/seal.json",pair_changes.CONTROL)["index"][k]
    control = base["files"]["control"]
    if base["input"]!=entry["trace"] or base["meta"]!=entry["meta"]:
        raise ValueError("Sai nguồn")
    start = pair_index.independent_starts(score.read_before(a01/k/"source.jsonl.gz"))
    inputs = score.metric.cohort(k)
    if inputs[0]!=entry["meta"]:
        raise ValueError("Khác miền chấm")
    people = sorted({z["id"] for frame in inputs[1] for z in frame})
    ids = {v:f"P{i+1:02d}" for i,v in enumerate(people)}
    rows, never = pair_changes.old_index(root/"K01R"/k/"control.json",control,start,inputs[-1])
    lock = pair_proof.ballots(a01,k,inputs,verified,source_lock,rows,never)
    alt = runtime.verify(root/"K14R/seal.json",pair_proof.OFFLINE)["index"][k]
    intervals.immutable(rows,runtime.verify(root/"K14R"/k/"stable.json",alt["files"]["stable"]["prediction"]))
    scope,cams = source.profile(k,entry,*cal)
    stream = source.stream(a01,k,entry,scope,cams)
    records = defaultdict(list)
    for (observed,_),grouped,voted,deferred in zip(stream,rows,inputs[-1],never,strict=True):
        lookup = {o.sample.token:axes.axis(o,cams,**spec) for o in observed
                  if o.sample.xy is not None and o.sample.token in voted}
        found = set()
        for g in grouped:
            members = sorted(z for z in map(tuple,g["sources"]) if z in voted)
            for p,q in combinations(members,2):
                a,b = lookup[p],lookup[q]
                x,y = voted[p],voted[q]
                event = axes.compare(a,b), x!=y, (p,q) in deferred
                if event[-1]:
                    found.add((p,q))
                for label in ("all","border" if a.border or b.border else "interior",f"C{p[0]}-C{q[0]}",
                              *sorted({ids[x],ids[y]})):
                    records[label].append(event)
        if found!=set(deferred):
            raise ValueError("Cặp chưa tách thay đổi")
    total = len(records["all"])
    fp = sum(b for _,b,_ in records["all"])
    persistent = sum(c for _,_,c in records["all"])
    if (fp!=counts["fp"] or total!=fp+counts["tp"] or persistent!=source_lock["neverSeparate"] or
            sum(len(v) for label,v in records.items() if label.startswith("P"))!=total+fp or
            sum(len(v) for label,v in records.items() if label.startswith("C"))!=total):
        raise ValueError("Sai tổng cặp")
    result = {label:rollup(items) for label,items in sorted(records.items())}
    print(k,total,fp,persistent,[(j,round(v["test"]["auc"],3) if v["test"]["auc"] is not None else None)
                               for j,v in result["all"].items()],flush=True)
    return dict(votesSHA=lock,groups=result)


def inputs(a01, root):
    base = source.index(a01)
    spec = score.settings()
    prior = runtime.verify(root/"D11R-report.json",ray_audit.INDEX)
    labels = runtime.verify(root/"D13R-report.json",pair_proof.VOTES)
    table = runtime.verify(root/"K16R-score-metrics.json",graph_oracle.METRICS)
    if (spec!=table["config"] or spec!=prior["score"] or spec!=labels["score"]
            or table["seal"]!=factorial.PARENT):
        raise ValueError("Bộ chấm hoặc nguồn thay đổi")
    return base,spec,prior["results"],labels["results"],table["results"]


def run(a01, root, out):
    data = inputs(a01,root)
    base,settings,prior,labels,table = data
    with legacy.protected():
        _, pins, cal = legacy.engine.m.read_source()
    spec = dict(height=1.7,margin=2,raster=runtime.verify(a01/"seal.json",source.TRACE)["config"]["raster"])
    result = {}
    for k, entry in base.items():
        target = table[k]["control_live"]["association"]["after"]
        result[k] = session(a01,root,k,entry,prior[k],target,labels[k],(cal,pins["calibration"].sha256),spec)
    passed = [m for m in axes.MEASURES if all(result[k]["groups"]["all"][m]["meets"]
                                             for k in ("retail0-c","64am-retail_1"))]
    if inputs(a01,root)!=data:
        raise ValueError("Đổi đầu vào")
    print("Đạt điều kiện tín hiệu",passed)
    print(runtime.write(out,dict(release=False,trace=source.TRACE,parent=graph_oracle.METRICS,settings=settings,
            config=spec,results=result,shortlist=passed,driver=runtime.pin(Path(__file__)),
            code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                  (axes,source,legacy,pair_proof,pair_index,pair_changes,intervals)})))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        cli.add_argument(name,type=Path)
    run(**vars(cli.parse_args()))
