"""D27. Hình học tương đối của hộp thô, không đọc ảnh hay đặc trưng người."""
import argparse
from collections import Counter,defaultdict
from math import dist
from pathlib import Path
from statistics import median

from . import gap_boxes as boxes, gap_evidence as gaps, raw_gap as raw, pair_index, runtime, score

D26 = "b316c8d40050cc2f769b6dc181c2e729bb36678fe221bc57ac29dd025e73d1da"


def shape(reference,box):
    a,b = [pair_index._rect(v[:4]) for v in (reference,box)]
    w,h,u,v = a[2]-a[0],a[3]-a[1],b[2]-b[0],b[3]-b[1]
    if min(w,h,u,v)<=0:
        raise ValueError("Hộp không có diện tích")
    area = max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    return dict(iou=pair_index._iou(a,b),inside=area/(u*v),width=u/w,height=v/h,
                centerX=(b[0]+b[2]-a[0]-a[2])/(2*h),top=(b[1]-a[1])/h,bottom=(b[3]-a[3])/h)


def select(person,refs,det):
    if not det:
        return None
    ref = pair_index._rect(refs[person])
    scores = [pair_index._iou(ref,pair_index._rect(d[:4])) for d in det]
    j = max(range(len(scores)),key=scores.__getitem__)
    iou = scores[j]
    if iou<=0:
        return None
    obj = pair_index._rect(det[j][:4])
    rival = max((pair_index._iou(pair_index._rect(b),obj) for k,b in refs.items() if k!=person),default=0.)
    alternative = max((s for k,s in enumerate(scores) if k!=j),default=0.)
    return j,iou,iou-rival,iou-alternative


class Stats:
    def __init__(self):
        self.count = Counter()
        self.values = defaultdict(list)

    def add(self,ref,box,clear,other,active,error):
        v = shape(ref,box)
        self.count.update(n=1,clear=int(clear),other=int(other),active=int(active),projected=int(error is not None),
                          near=int(error is not None and error<=.5),bottomHigh=int(v["bottom"]<0),
                          clipped=int(ref[0]<=0 or ref[1]<=0 or ref[2]>=640 or ref[3]>=360))
        if error is not None:
            self.values["error"].append(error)
        for name,value in v.items():
            self.values[name].append(value)

    def report(self):
        return dict(count=self.count,medians={k:median(v) for k,v in self.values.items()})


def examine(k,item,rows,entry,original,a01):
    meta,truth,_,votes = score.metric.cohort(k)
    other,reference = score.metric.audit.references(k)
    if meta!=item["meta"] or other!=truth:
        raise ValueError("Đổi tham chiếu")
    names = {v:f"P{i+1:02d}" for i,v in enumerate(sorted({p["id"] for frame in truth for p in frame}))}
    det = raw.read_raw(k,entry)
    index = {}
    for row in original["people"]:
        for tick in range(row["frame"]+1,row["start"]):
            cell = tick-meta["start"],row["trajectory"]
            if cell in index:
                raise ValueError("Trùng khoảng")
            index[cell] = row
    segments = {(r["trajectory"],r["frame"]):r for r in original["people"]}
    by_group,by_event,check = defaultdict(Stats),defaultdict(Stats),defaultdict(Counter)
    sync = defaultdict(Counter)
    packets = score.audit.driver.stream(a01,k,entry)
    for t,(frame,gt,bank,tags,packet) in enumerate(zip(rows,truth,reference,votes,packets,strict=True)):
        pos = {p["id"]:(p["x"],p["y"]) for p in gt}
        hits = score.metric.audit.matches(frame,gt,t)
        targets = sorted(a for a in pos.keys()-set(hits.values())-set(tags.values()) if (t,names[a]) in index)
        observations = {(o["camera"],o["local"]):o for o in packet["observations"]}
        high,low = Counter(),Counter()
        for c,known in bank.items():
            key = f"C{c}"
            refs = {str(a):v for a,v in known.items()}
            active = raw.source.links(packet["detector"][str(c)])
            index_local = {j:z for z,(j,_) in active.items()}
            raw_boxes = det[str(c)][t]
            if len(active)!=len(index_local):
                raise ValueError("Hộp bị lặp")
            for z,(j,_) in active.items():
                person = tags.get((c,z))
                if person is None:
                    continue
                obs = observations[c,z]
                if raw_boxes[j]!=[*obs["box"],obs["score"]]:
                    raise ValueError("Đổi quan sát")
                point = obs["projected"]
                error = None if point is None or person not in pos else dist(pos[person],point[:2])
                by_group[key,"reference"].add(refs[person],raw_boxes[j],True,False,True,error)
            if not targets:
                continue
            voted,_ = pair_index.ballot_table([[j,*r] for j,r in enumerate(raw_boxes)],known)
            for person in targets:
                if person not in refs:
                    continue
                name = names[person]
                event = index[t,name]
                token = (name,event["frame"])
                counters = check[token,key]
                counters["attempts"] += 1
                best = select(person,refs,raw_boxes)
                if not best:
                    continue
                j,iou,first,second = best
                if iou>=.5:
                    continue
                counters["lowIoU"] += 1
                l = index_local.get(j)
                active_here = l is not None
                point = observations[c,l]["projected"] if active_here else None
                error = dist(pos[person],point[:2]) if point is not None else None
                clear = min(first,second)>=.1
                params = refs[person],raw_boxes[j],clear,j in voted and voted[j]!=person,active_here,error
                by_group[key,"low"].add(*params)
                by_event[token,key,"low"].add(*params)
                if clear:
                    by_group[key,"margin"].add(*params)
                    by_event[token,key,"margin"].add(*params)
                    v = shape(refs[person],raw_boxes[j])
                    if v["bottom"]<0:
                        high[token] += 1
                    elif v["bottom"]>0:
                        low[token] += 1
        for person in targets:
            name = names[person]
            token = (name,index[t,name]["frame"])
            sync[token].update(ticks=1,raised=int(high[token]>=2),lowered=int(low[token]>=2),
                               contrary=int(high[token]>0 and low[token]>0))
    summaries = []
    for token,row in segments.items():
        groups = {}
        if sync[token]["ticks"]!=row["reasons"].get("noVote",0):
            raise ValueError("Sai mẫu số khoảng")
        for key,v in row["views"].items():
            if any(v.get(k,0)!=check[token,key][k] for k in ("attempts","lowIoU")):
                raise ValueError("Khác D26")
            groups[key] = {flag:by_event[token,key,flag].report() for flag in ("low","margin")}
        summaries.append(dict(trajectory=token[0],frame=token[1],cameras=groups,agreement=sync[token]))
    if sum(s.count["n"] for (c,g),s in by_group.items() if g=="reference")!=sum(map(len,votes)):
        raise ValueError("Mất phiếu đối chứng")
    return dict(events=summaries,cameras={c+"_"+g:z.report() for (c,g),z in by_group.items()})


def run(a01,root,out):
    def spec():
        return dict(driver=runtime.pin(Path(__file__)),parent=D26,
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in (boxes,gaps,raw,pair_index)})
    stamps = spec()
    baseline = runtime.verify(root/"D26-report.json",D26)
    times = runtime.verify(root/"D25-report.json",boxes.D25)
    if baseline["config"]["driver"]!=stamps["code"][boxes.__name__] or baseline["config"]["gaps"]!=boxes.D25:
        raise ValueError("Sai chẩn đoán nền")
    before = gaps.master.inputs(a01,root)
    _,seal,_,parent,arm = before
    source = score.audit.checked(a01)["index"]
    results = {}
    for k,item in seal["index"].items():
        rows = runtime.verify(root/parent/k/(arm+".json"),item["files"][arm]["prediction"])
        original = baseline["results"][k]
        events = times["results"][k]["people"]
        lookup = {(r["trajectory"],r["frame"]) for r in original["people"]}
        if lookup!={(n,e["frame"]) for n,line in events.items() for e in line if e["gap"]}:
            raise ValueError("Lệch biên")
        results[k] = examine(k,item,rows,source[k],original,a01)
        print(k,len(results[k]["events"]),flush=True)
    if before!=gaps.master.inputs(a01,root) or spec()!=stamps:
        raise ValueError("Đổi dữ liệu")
    print(runtime.write(out,dict(config=stamps,release=False,results=results)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    run(**vars(p.parse_args()))
