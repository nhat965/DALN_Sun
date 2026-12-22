"""Kiểm các chuyển tiếp gán chủ trên cùng tập điểm. Chỉ chấm sau niêm phong."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path

from . import runtime, score, windows, rewire_score, intervals
from packages.core2 import edits, lifted


def frame_info(rows, truth, pairs):
    labels = {name:f"P{i+1:02d}" for i,name in enumerate(sorted({p["id"] for z in truth for p in z}))}
    return [{p["id"]:dict(person=labels.get(match.get(i)),slot=i) for i,p in enumerate(batch)}
            for batch,match in zip(rows,pairs,strict=True)]


def transitions(original, new, hits, votes, hz, config):
    intervals.immutable(original,new)
    changed=edits.delta(original,new,hz,config)
    before,after=edits.index(original),edits.index(new)
    counts={}
    for name,delta in (("removed",before-after),("added",after-before)):
        counts[name]=rewire_score.quality(delta,hits,votes,original)
        if counts[name]["n"]!=len(changed[name]):
            raise ValueError("Lệch số cạnh")
    return changed, counts


def compare(rows, old, hits, truth, votes, digest, hz):
    pairs=[score.metric.audit.matches(frame,ref,t)
           for t,(frame,ref) in enumerate(zip(rows,truth,strict=True))]
    if hits!=pairs:
        raise ValueError("Thay thứ tự gán sàn")
    changes,counts=transitions(old,rows,hits,votes,hz,lifted.Config())
    if changes!=digest:
        raise ValueError("Đổi dấu vết")
    summary=Counter()
    spans=defaultdict(list)
    for t,(frame,original,matched) in enumerate(zip(rows,old,hits,strict=True)):
        for j,(a,b) in enumerate(zip(original,frame,strict=True)):
            if a["id"]==b["id"]:
                continue
            actor=matched.get(j)
            summary["ticks"]+=1
            summary["unknown"]+=int(actor is None)
            spans[a["id"],b["id"]].append(t)
    summary["runs"]=sum(1+sum(j!=i+1 for i,j in zip(ticks,ticks[1:])) for ticks in spans.values())
    return dict(edits=summary,edges=counts)


def episode(key, arm, entry, old, rows, edits_log, truth, hits):
    seq=[r for r in edits_log if r["applied"]]
    if not seq:
        return None
    q=max(seq,key=lambda e:len(e["applied"]))
    hz=entry["meta"]["fps"]
    names=q["owners"]
    before,after=frame_info(old,truth,hits),frame_info(rows,truth,hits)
    frames=[]
    for t in range(max(0,q["left"]-2*hz),min(len(rows),q["right"]+2*hz+1)):
        frames.append(dict(tick=t,frame=t+entry["meta"]["start"],
                           original={k:before[t][k] for k in names if k in before[t]},
                           trial={k:after[t][k] for k in names if k in after[t]}))
    return dict(session=key,arm=arm,owners=names,start=q["start"],stop=q["end"]+1, frames=frames,
                fps=hz,first=entry["meta"]["start"],source="reconstructed")


def run(a01, folder, pin, out):
    seal=score.validate(a01,folder,pin,"core2")[0]
    spec=score.settings()
    results={}
    for key,entry in seal["index"].items():
        root=folder/key
        old=runtime.verify(root/"control.json",entry["files"]["control"]["prediction"])
        meta,truth,_,votes=score.metric.cohort(key)
        if meta!=entry["meta"]:
            raise ValueError("Sai phiên")
        hits=[score.metric.audit.matches(row,ref,t) for t,(row,ref) in enumerate(zip(old,truth,strict=True))]
        table=results[key]={}
        reference=windows.tables(old,truth,hits)
        for m,f in entry["files"].items():
            rows=runtime.verify(root/(m+".json"),f["prediction"])
            log=runtime.verify(root/(m+"-segments.json"),f["segments"])
            delta=runtime.verify(root/(m+"-transitions.json"),f["transitions"])
            result=compare(rows,old,hits,truth,votes,delta,meta["fps"])
            view=episode(key,m,entry,old,rows,log,truth,hits)
            after=windows.tables(rows,truth,hits)
            before,final=(windows.sweep(z,meta["fps"]*10) for z in (reference,after))
            totals={k:sum(a[k]-b[k] for a,b in zip(final,before,strict=True)) for k in windows.FIELDS}
            more=sum(a["other"]>b["other"] or a["missing"]>b["missing"] for a,b in zip(final,before,strict=True))
            if sum(totals.values()) or totals["unknown"]!=0:
                raise ValueError("Khác giao nhãn")
            table[m]=dict(**result,effect=totals,phasesWorse=more,case=view)
            print(key,m,result["edits"],totals["other"],totals["missing"],more,flush=True)
    if score.validate(a01,folder,pin,"core2")[0]!=seal or spec!=score.settings():
        raise ValueError("Thay đổi trong khi chấm")
    print(runtime.write(out,dict(source=pin,release=False,score=spec,results=results,
                                  code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                                        (rewire_score,intervals,windows,edits,lifted)},
                                  driver=runtime.pin(Path(__file__)))))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for arg in ("a01","folder","pin","out"):
        p.add_argument(arg,type=str if arg=="pin" else Path)
    run(**vars(p.parse_args()))
