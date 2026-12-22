"""D18. Truy ngược mốc không khớp sàn tới chỉ số hộp trước ByteTrack. Chỉ chẩn đoán."""
import argparse
from collections import Counter, defaultdict
from math import dist, isfinite
from pathlib import Path

from . import score, runtime, source, intervals, pair_index, missing, gate

OFFLINE = "351e10049e801a135b26d535e7537c08ce154f8c3208f889f2b083ad656b4a0a"
D05 = "92219cdf77a94a5b955ae81d09012ee91013a5b3b58efd7ba2da229912b8e826"
ORDER = ("outsideRaster", "noOverlap", "lowIoU", "ambiguous", "below", "boundary",
         "unassigned", "unconfirmed", "afterFilter")
USABLE = ORDER[6:]


def read_raw(key, entry):
    d = score.audit.driver
    if key not in d.KEYS or entry["meta"]["variant"]!=key:
        raise ValueError("Sai phạm vi nguồn")
    pins = entry["detections"]
    if key==gate.R0:
        det = {c:runtime.verify(d.abcd_local.out/f"mmp-{c}-y.json", v)["frames"] for c,v in pins.items()}
    else:
        original = d.source
        manifest = runtime.verify(original.rs.OUT/"manifest.json",original.rs.MANIFEST)
        rec, = [r for r in manifest["sessions"] if r["key"]==key]
        cal, = [v for v in manifest["calibration"] if v["member"].startswith(rec["split"]+"/")]
        meta = entry["meta"]
        if (cal["sha256"]!=meta["calibration"] or rec["recording"]+"/"+rec["session"]!=source.RECORDS[key]
                or pins!={"all":meta["inputs"]["detections"]}):
            raise ValueError("Sai recording hoặc hiệu chuẩn")
        doc = runtime.verify(original.rs.OUT/key/"detections.json",pins["all"])
        d.retail4_route.validate(key,doc,rec)
        det = doc["frames"]
    if not det or any(len(rows)!=entry["frames"] for rows in det.values()):
        raise ValueError("Thiếu khung phát hiện")
    return det


def link(raw, packet, observed):
    """Chỉ số của A01 trỏ về mảng gốc, kể cả khi có hộp bị bỏ qua trước ByteTrack."""
    active = source.links(packet)
    if (len(raw)!=packet["count"] or any(len(x)!=5 or not all(map(isfinite,x)) or
            not (x[0]<x[2] and x[1]<x[3] and 0<=x[4]<=1) for x in raw)
            or packet["eligible"]!=[j for j,x in enumerate(raw) if x[-1]>=.1]):
        raise ValueError("Sai tập hộp đầu vào")
    if [[k,*raw[j]] for k,(j,_) in active.items()]!=observed:
        raise ValueError("Không khớp từng hộp sau lọc")
    states = {}
    for _,j,state,kind,_ in packet["tracks"]:
        if kind=="OBSERVED":
            if state not in ("ACTIVE","UNCONFIRMED") or raw[j][4]<=.1:
                raise ValueError("Hộp đã nhận trái trạng thái ByteTrack")
            states[j] = state
    return states


def classify(target, refs, raw, votes, states):
    """Lấy tiến độ xa nhất. Cột IoU được chặn trong raster đúng như bộ đánh giá."""
    ref = pair_index._rect(refs[target])
    iou = [pair_index._iou(ref,pair_index._rect(r[:4])) for r in raw]
    best = max(iou,default=0.)
    if not pair_index._area(ref):
        return "outsideRaster", None
    if best==0:
        return "noOverlap", None
    if best<.5:
        return "lowIoU", None
    if target not in votes:
        return "ambiguous", None
    j = votes[target]
    if iou[j]!=best:
        raise ValueError("Phiếu không trùng hộp tốt nhất")
    s = raw[j][-1]
    if s<.1:
        return "below", j
    if s==.1:
        return "boundary", j
    if j not in states:
        return "unassigned", j
    if states[j]=="UNCONFIRMED":
        return "unconfirmed", j
    return "afterFilter", j


def choose(views):
    if not views or not set(views.values())<=set(ORDER):
        raise ValueError("Không có góc nào đã phân loại")
    return max(views.values(),key=ORDER.index)


def score_band(conf):
    return ("below" if conf<.1 else "boundary" if conf==.1 else "low" if conf<=.25 else
            "highWithoutBirth" if conf<.45 else "highWithBirth")


def analyze(key, entry, det, stream, truth, all_boxes, labels, rows, stable, known):
    people = sorted({p["id"] for frame in truth for p in frame})
    names = {a:f"P{i+1:02d}" for i,a in enumerate(people)}
    by_id = {v:Counter() for v in names.values()}
    by_cam, bands, timeline, track_stats = defaultdict(Counter),defaultdict(Counter),[],Counter()
    history = defaultdict(Counter)
    for t,(packet,ref,bank,tags,row,post) in enumerate(zip(stream,truth,all_boxes,labels,rows,stable,strict=True)):
        current = score.metric.audit.matches(row,ref,t)
        if (current!=score.metric.audit.matches(post,ref,t) or t!=packet["t"] or
                packet["frame"]!=entry["meta"]["start"]+t or det.keys()!=packet["detector"].keys() or
                set(map(str,bank))!=det.keys()):
            raise ValueError("Lệch vị trí, góc hoặc thời gian")
        xy = {p["id"]:(p["x"],p["y"]) for p in ref}
        targets = sorted(xy.keys()-set(current.values())-set(tags.values()))
        views = defaultdict(dict)
        active, cam_votes = defaultdict(list), {}
        for o in packet["observations"]:
            active[o["camera"]].append([o["local"],*o["box"],o["score"]])
        if not active.keys()<=bank.keys():
            raise ValueError("Camera lạ")
        for c, refs in bank.items():
            raw = det[str(c)][t]
            states = link(raw,packet["detector"][str(c)],active[c])
            track_stats.update(dict(raw=len(raw),above=sum(x[4]>.1 for x in raw),
                                    assigned=len(states),active=len(active[c])))
            if not targets:
                continue
            loc, _ = pair_index.ballot_table(active[c],refs)
            cam_votes.update({(c,k):a for k,a in loc.items()})
            scaled = {str(a):box for a,box in refs.items()}
            if not scaled.keys() & set(targets):
                continue
            first = [[j,*r] for j,r in enumerate(raw)]
            voted, _ = pair_index.ballot_table(first,refs)
            votes = {person:j for j,person in voted.items()}
            if len(votes)!=len(voted):
                raise ValueError("Hai detection nhận cùng phiếu")
            for a in targets:
                if a not in scaled:
                    continue
                cause,j = classify(a,scaled,raw,votes,states)
                label = f"C{c}"
                by_cam[label][cause] += 1
                views[a][label] = cause
                if j is not None:
                    bands[cause][score_band(raw[j][4])] += 1
                timeline.append((t,names[a],c,j,cause))
        if targets and cam_votes!=tags:
            raise ValueError("Đổi phiếu local tại mốc trượt")
        for a in targets:
            which = names[a]
            case = choose(views[a]) if a in views else "noBox"
            by_id[which][case] += 1
            near = any(dist(xy[a],xy[b])<=.75 for b in xy if a!=b)
            history[case]["near" if near else "far"] += 1
            history[case]["cameras"] += len(views[a])
            history[case]["withSeveralClear"] += int(sum(v in USABLE for v in views[a].values())>=2)
    total = sum(by_id.values(), Counter())
    for p,counts in by_id.items():
        d = known[p]["counts"]
        if counts["noBox"]!=d.get("noBox",0) or sum(counts[k] for k in ORDER)!=d.get("noVote",0):
            raise ValueError("Sai số mốc so với D05")
    if (sum(v.total() for v in by_cam.values())!=len(timeline) or
            sum(h["cameras"] for h in history.values())!=len(timeline) or
            any(h["near"]+h["far"]!=total[k] for k,h in history.items()) or
            sum(v.total() for v in bands.values())!=sum(v[k] for v in by_cam.values() for k in ORDER[4:])):
        raise ValueError("Sai tổng góc hoặc người")
    usable = sum(total[k] for k in USABLE)
    missed = sum(total[k] for k in ORDER)
    print(key,usable,missed,total,flush=True)
    return dict(total=total,cameras=by_cam,paths=by_id,confidenceByView=bands,nearby=history,
                counts=track_stats,noVote=missed,usable=usable,over20=usable*5>missed,
                sha=pair_index.digest(sorted(timeline)))


def run(a01, root, out):
    settings = score.settings()
    baseline = runtime.verify(root/"D05-report.json",D05)
    if (baseline["code"]!=runtime.pin(Path(missing.__file__)) or baseline["metrics"]!=settings or
            baseline["release"] is not False or baseline["arm"]!="joint_causal"):
        raise ValueError("Khác D05")
    entries = score.audit.checked(a01)["index"]
    pins = (("G02R",baseline["pin"]),("K14R",OFFLINE))
    def modules():
        return {m.__name__:runtime.pin(Path(m.__file__)) for m in (
            source,intervals,pair_index,missing,score.audit.driver.retail4_route,score.audit.driver)}
    code = modules()
    driver = runtime.pin(Path(__file__))
    def checks():
        return [score.validate(a01,root/n,pin,"core2")[0]["index"] for n,pin in pins]
    ledger = checks()
    results = {}
    for key,entry in entries.items():
        meta,truth,_,labels = score.metric.cohort(key)
        check,boxes = score.metric.audit.references(key)
        if meta!=entry["meta"] or check!=truth:
            raise ValueError("Đổi mốc tham chiếu")
        seq,final = [runtime.verify(root/n/key/(arm+".json"),it[key]["files"][arm]["prediction"])
                     for (n,_),arm,it in zip(pins,(baseline["arm"],"stable"),ledger,strict=True)]
        intervals.immutable(seq,final)
        def stream():
            return score.audit.driver.stream(a01,key,entry)
        old = baseline["results"][key]
        if missing.observe(truth,boxes,labels,seq,stream())!=old:
            raise ValueError("Không tái lập D05")
        results[key] = analyze(key,entry,read_raw(key,entry),stream(),truth,boxes,labels,seq,final,old)
    if (ledger!=checks() or score.settings()!=settings or runtime.pin(root/"D05-report.json")!=D05 or
            code!=modules() or driver!=runtime.pin(Path(__file__))):
        raise ValueError("Dữ liệu thay đổi giữa chừng")
    print(runtime.write(out,dict(trace=source.TRACE,prior=D05,settings=settings,results=results,
        prioritizeLocal=all(results[k]["over20"] for k in (gate.R0,gate.R1)),
        pins=pins,release=False,driver=driver,code=code)))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        cli.add_argument(name,type=Path)
    run(**vars(cli.parse_args()))
