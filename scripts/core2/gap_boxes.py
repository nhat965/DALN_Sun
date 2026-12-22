"""D26. Hộp thật tại các khoảng trống đã được D25 xác định, đối chiếu từng dòng D18R."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path

from . import gap_evidence as gaps, pair_index, raw_gap as raw, runtime, score

D18 = "17aaf9e173871fd797315bb79981721af9e10f622d01ee3a9e2a131cb08d4b26"
D25 = "60325ae97de5dab7d9a7a58914153f786c051943d070973c71bd64e7574ff9e3"


def new_table(entries,offset):
    index = {}
    events = []
    for name,items in entries.items():
        for entry in items:
            if not entry["gap"]:
                continue
            row = dict(trajectory=name,**entry,total=Counter(),views=defaultdict(Counter),clearTicks=[])
            events.append(row)
            cells = range(row["frame"]+1,row["start"])
            if len(cells)!=row["gap"] or sum(row["reasons"].values())!=row["gap"]:
                raise ValueError("Khoảng trống không khớp")
            for tick in cells:
                key = tick-offset,name
                if key in index or key[0]<0:
                    raise ValueError("Khoảng chồng nhau")
                index[key] = row
    return index,events


def span(ticks):
    best = active = 0
    prev = -2
    for t in ticks:
        if t<=prev:
            raise ValueError("Thời gian bị đảo hoặc trùng")
        active = active+1 if t==prev+1 else 1
        best = max(best,active)
        prev = t
    return best


def best_view(target,boxes,raw_boxes):
    rect = pair_index._rect(boxes[target])
    if not raw_boxes:
        return None
    overlap = [pair_index._iou(rect,pair_index._rect(r[:4])) for r in raw_boxes]
    j = max(range(len(overlap)),key=overlap.__getitem__)
    q = overlap[j]
    band = "none" if q==0 else "weak" if q<.25 else "partial" if q<.5 else "pass"
    return band,raw.score_band(raw_boxes[j][-1])


def summarize(events):
    groups = defaultdict(Counter)
    for e in events:
        total = e["total"]
        usable = sum(total[k] for k in raw.USABLE)
        ticks = e.pop("clearTicks")
        if (e["reasons"].get("noVote",0)!=total.total() or len(ticks)!=usable):
            raise ValueError("Khác D25")
        for count in e["views"].values():
            if (count["attempts"]!=sum(count[k] for k in raw.ORDER)
                    or count["attempts"]!=count["empty"]+sum(count[k] for k in ("none","weak","partial","pass"))):
                raise ValueError("Sai tổng góc")
        e.update(usable=usable,longest=span(ticks),majority=2*usable>e["gap"])
        key = ("change_" if e["changed"] else "same_")+e["band"]
        groups[key].update(total)
        groups[key].update(events=1,gap=e["gap"],noVote=total.total(),usable=usable,
                           withMajority=int(e["majority"]))
    return dict(people=events,summary=groups)


def examine(k,entry,rows,a01,ref,gap):
    meta,truth,_,tags = score.metric.cohort(k)
    other,boxes = score.metric.audit.references(k)
    det = raw.read_raw(k,entry)
    if meta!=entry["meta"] or other!=truth:
        raise ValueError("Sai nguồn hộp")
    people = sorted({p["id"] for f in truth for p in f})
    names = {v:f"P{i+1:02d}" for i,v in enumerate(people)}
    index,events = new_table(gap["people"],meta["start"])
    src = score.audit.driver.stream(a01,k,entry)
    cells,counts = [],{n:Counter() for n in names.values()}
    for t,(packet,frame,refs,bank,votes) in enumerate(zip(src,rows,truth,boxes,tags,strict=True)):
        current = score.metric.audit.matches(frame,refs,t)
        targets = sorted({p["id"] for p in refs}-set(current.values())-set(votes.values()))
        if not targets:
            continue
        active = defaultdict(list)
        for o in packet["observations"]:
            active[o["camera"]].append([o["local"],*o["box"],o["score"]])
        views = defaultdict(dict)
        for c,table in bank.items():
            raw_boxes = det[str(c)][t]
            status = raw.link(raw_boxes,packet["detector"][str(c)],active[c])
            scaled = {str(a):b for a,b in table.items()}
            if not set(targets)&scaled.keys():
                continue
            first = [[j,*r] for j,r in enumerate(raw_boxes)]
            found,_ = pair_index.ballot_table(first,table)
            ballots = {v:j for j,v in found.items()}
            if len(found)!=len(ballots):
                raise ValueError("Ghép hai hộp")
            for a in targets:
                if a not in scaled:
                    continue
                cause,j = raw.classify(a,scaled,raw_boxes,ballots,status)
                name = names[a]
                cells.append((t,name,c,j,cause))
                views[a][c] = cause
                record = index.get((t,name))
                if record is None:
                    continue
                summary = record["views"][f"C{c}"]
                summary[cause] += 1
                summary["attempts"] += 1
                quality = best_view(a,scaled,raw_boxes)
                if quality is None:
                    summary["empty"] += 1
                else:
                    band,confidence = quality
                    summary[band] += 1
                    summary["top_"+confidence] += 1
                if j is not None:
                    summary["mutual_"+raw.score_band(raw_boxes[j][-1])] += 1
                x,y,u,v = scaled[a]
                if x<=0 or y<=0 or u>=640 or v>=360:
                    summary["border"] += 1
        for a in targets:
            name = names[a]
            label = raw.choose(views[a]) if views[a] else "noBox"
            counts[name][label] += 1
            if (t,name) in index:
                event = index[t,name]
                event["total"][label] += 1
                if label in raw.USABLE:
                    event["clearTicks"].append(t)
    if pair_index.digest(sorted(cells))!=ref["sha"] or counts!=ref["paths"]:
        raise ValueError("Dòng bằng chứng khác D18R")
    result = summarize(events)
    for key,values in gap["summary"].items():
        if "adjacent" in key:
            continue
        if any(result["summary"][key][f]!=values.get(f,0) for f in ("gap","events","noVote")):
            raise ValueError("Thiếu thống kê sự kiện")
    print(k,{s:(p["usable"],p["noVote"],p["gap"]) for s,p in result["summary"].items()},flush=True)
    return result


def run(a01,root,out):
    def config():
        return dict(prior=D18,gaps=D25,driver=runtime.pin(Path(__file__)),
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in (raw,gaps,pair_index)})
    stamp = config()
    ref = runtime.verify(root/"D18R-report.json",D18)
    timing = runtime.verify(root/"D25-report.json",D25)
    if (ref["driver"]!=runtime.pin(Path(raw.__file__)) or ref["settings"]!=score.settings()
            or timing["config"]["driver"]!=runtime.pin(Path(gaps.__file__))):
        raise ValueError("Khác mã")
    frozen = gaps.master.inputs(a01,root)
    _,seal,_,parent,arm = frozen
    data = score.audit.checked(a01)["index"]
    results = {}
    for k,item in seal["index"].items():
        rows = runtime.verify(root/parent/k/(arm+".json"),item["files"][arm]["prediction"])
        results[k] = examine(k,data[k],rows,a01,ref["results"][k],timing["results"][k])
    if config()!=stamp or frozen!=gaps.master.inputs(a01,root):
        raise ValueError("Đổi nguồn")
    print(runtime.write(out,dict(config=stamp,release=False,results=results)))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        cli.add_argument(name,type=Path)
    run(**vars(cli.parse_args()))
