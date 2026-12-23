"""EXT-D24. Cùng đoạn ngắt quá giới hạn một khung, chỉ xóa detection trong nửa ảnh."""
import argparse
from fractions import Fraction
from pathlib import Path
from time import perf_counter

from . import runtime,transfer_check as qa,transfer_expiry as expiry,transfer_factors as factors
from . import transfer_interruptions as gap

POLICY = qa.REPORT/"EXTERNAL_LOCALIZATION_PROTOCOL.md"
D21 = "a1708997669a95ff6704626deb7998b3615d50d830b18adf913e818383d57fc0"
CASES = ("clean","whole","left","right")


def restrict(boxes,spans,width,case):
    """Trả chỉ mục detector thật sự, kể cả khi hàng bị lấy bớt xen kẽ."""
    qa.check(case in CASES and width>0,"Sai tình huống")
    active = {t for a,b in spans for t in range(a,b)} if case!="clean" else set()
    qa.check(not active or min(active)>=0 and max(active)<len(boxes),"Sai thời điểm")
    result,source = [],[]
    for t,row in enumerate(boxes):
        ids = [i for i,p in enumerate(row) if t not in active or
               (case=="left" and p[0]+p[2]>=width) or (case=="right" and p[0]+p[2]<width)]
        result.append([row[i] for i in ids])
        source.append(ids)
    return result,source,dict(hiddenFrames=len(active),affected=sum(len(x)!=len(y) for x,y in
                               zip(boxes,result,strict=True)),hiddenBoxes=sum(map(len,boxes))-sum(map(len,result)))


def remap(local,source):
    out = []
    for ids,origin in zip(local,source,strict=True):
        qa.check(len(set(ids))==len(ids) and len(set(origin))==len(origin) and
                 all(0<=i<len(origin) for i in ids),"Lệch chỉ mục nguồn")
        out.append([origin[i] for i in ids])
    return out


def assess(video,scoring,series,indices,cases,pairs,key,baseline):
    xml = video.labels(key)
    labels = scoring.prefix(xml,key,len(series["clean"]["duel"])) if xml else None
    qa.check(bool(labels)==(key not in expiry.CLIPS),"Lệch nhóm nhãn")
    if labels:
        ref = [{int(item.get("id")) for item in f.findall("objectlist/object")} for f in labels]
    clean,results = {},{}
    for test in CASES:
        pred = series[test]
        stats = scoring.single(pred,xml,key)
        if labels:
            people,hits = scoring.box_links(labels,pred["duel"][:len(labels)])
        arms = {}
        for arm in gap.ARMS:
            s = stats[arm]
            score = dict(score=s)
            if labels:
                track = pred[arm][:len(labels)]
                ev = scoring.events([[dict(id=p[0]) for p in f] for f in track],hits)
                qa.check(s["IDSW"]==sum(sum(v.values()) for v in ev.values()),"Sai số đổi")
                if test=="clean":
                    clean[arm] = ev
                score.update(anchors=gap.labelled(cases,ref,hits,track),
                             versusClean=scoring.paired(clean[arm],ev,people),
                             adjacentChanges=sum(ev["adjacent"].values()),gapChanges=sum(ev["gap"].values()))
            else:
                score["visual"] = gap.visual(pairs,indices["clean"],indices[test],pred[arm],pred["duel"])
            arms[arm] = score
        if test=="clean":
            qa.check(arms==baseline,"Khác đối chứng D18")
        results[test] = arms
    return dict(cases=results)


def run(root,out):
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts.g04_history_latency import peak_bytes
    scoring = trace.scoring
    _,_,original,control = qa.pair(root,"EXT-D18a","EXT-D18b",expiry.D18)
    _,_,above,check = qa.pair(root,"EXT-D21a","EXT-D21b",D21)
    pre = gap.get_schedule(root)
    out.mkdir(exist_ok=False,parents=True)
    begin = perf_counter()

    def config():
        extra = (qa,trace,expiry,gap.anchor,gap,factors,video,video.capture,video.real,video.DEV)
        return dict(pipeline=scoring.config(Path(__file__),"video",extra),policy=runtime.pin(POLICY),
                    seed=22012,source=factors.VIDEO,parent=expiry.D18,expiry=D21,
                    cases=CASES,arms=gap.ARMS,pre=gap.PRE,votes=gap.VOTES,release=False)

    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    index,files = video.checked(root/"X00a",factors.VIDEO)
    views = {k:[c for c in pre["cases"] if c["session"]==k] for k in pre["local"]}
    qa.check(views.keys()==original["predictions"].keys() and len(views)==15,"Lệch tập video")
    cache,info,timings,stamps = {},{},{},{}
    for key,cases in views.items():
        outputs,links,details,times,hashes = {},{},{},{},{}
        boxes = video.detections(root/"X00a",files,index,key)
        rate = Fraction(index[key]["rate"])
        width = 640 if key in expiry.CLIPS else 384
        qa.check(all(0<=p[0]<p[2]<=width for f in boxes for p in f),"Sai kích thước ảnh")
        memory,_ = expiry.limits(engine.bytetrack,rate)
        full,spans = expiry.dropout(boxes,cases,memory+1)
        for test in CASES:
            current,detection_ids,stats = restrict(boxes,spans,width,test)
            qa.check(test!="whole" or current==full,"Lệch phép ngắt toàn bộ")
            pred,ids,meta,times[test],local = gap.infer(engine,video,current,rate,key)
            positions = remap(ids,detection_ids)
            pins = scoring.pins(pred)
            if test=="clean" or test=="whole" and key in expiry.CLIPS:
                if test=="clean":
                    parent,diag = original["predictions"][key][test],original["diagnostics"][key][test]
                else:
                    parent = above["predictions"][key]["above"]
                    diag = above["diagnostics"][key]["cases"]["above"]
                qa.check(pins==parent and diag["indices"]==runtime.digest(positions)
                         and local==diag["local"],"Chênh D18 hoặc D21")
            outputs[test],links[test] = pred,positions
            details[test] = dict(stats,ticks=len(boxes),local=local,indices=runtime.digest(positions),
                                 kept=meta["kept"],detector=sum(map(len,current)),memory=memory,width=width)
            hashes[test] = pins
        qa.check(details["whole"]["hiddenBoxes"]==sum(details[k]["hiddenBoxes"] for k in ("left","right")),
                 "Hai nửa ảnh không bù nhau")
        cache[key],info[key],timings[key],stamps[key] = (outputs,links),details,times,hashes
        print("Đã kiểm",key,flush=True)
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=stamps,diagnostics=info,release=False))
    print("Đã khóa",seal,flush=True)
    marks = runtime.verify(root/"EXT-D17-votes.json",gap.VOTES)
    qa.check(marks["pages"]==gap.PRE and not marks["groundTruth"] and not marks["release"],"Khác phiếu")
    results = {}
    for key,cases in views.items():
        pred,indices = cache.pop(key)
        for test in CASES:
            scoring.verify(pred[test],stamps[key][test])
            qa.check(runtime.digest(indices[test])==info[key][test]["indices"],"Thay đổi dấu vết")
        pairs = gap.decode(cases,marks["marks"],indices["clean"])
        session = assess(video,scoring,pred,indices,cases,pairs,key,control["sessions"][key]["cases"]["clean"])
        if key in expiry.CLIPS:
            qa.check(all(session["cases"]["whole"][a]["visual"]==check["scores"][key]["above"][a]
                         for a in gap.ARMS),"Đổi kết quả phiếu")
        results[key] = session
        for test in CASES:
            scoring.verify(pred[test],stamps[key][test])
        print("Đã chấm",key,flush=True)
    qa.check(runtime.pin(out/"seal.json")==seal and cfg==config(),"Thay đổi niêm phong")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),timings=timings))
    print(runtime.write(out/"metrics.json",dict(seal=seal,sessions=results,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
