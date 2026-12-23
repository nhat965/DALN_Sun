"""EXT-D17–18. Hai mốc cùng người và thử mất tín hiệu trước ByteTrack."""
import argparse
from collections import Counter
from fractions import Fraction
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_anchors as anchor, transfer_check as qa, transfer_factors as factors

PRE = "b2ba8fce830b8c5e51500b06e025ea59413f2e717c6259ec4b09d25a07ec4f41"
VOTES = "7e73284421fd122912e8125c9ed811ffae6dc7b380812e54166e492bbe6c8824"
CASES = {"clean":0, "loss500":500, "loss1000":1000}
ARMS = ("prior","duel","K01R","K07","K14R","K19","duel_K19")


def get_schedule(root):
    for suffix in "ab":
        folder = root/("EXT-D17-pre-"+suffix)
        pre = runtime.verify(folder/"seal.json",PRE)
        cfg = runtime.verify(folder/"config.json",pre["policy"])
        qa.check(cfg["policy"]==runtime.pin(anchor.POLICY) and cfg["source"]==factors.VIDEO and
                 cfg["pipeline"]["driver"]==runtime.pin(Path(anchor.__file__)) and
                 len(pre["cases"])==86 and len(pre["pages"])==22 and not pre["release"],"Đổi lịch D17")
        for name,pin in pre["pages"].items():
            qa.check(Path(name).name==name and runtime.pin(folder/name)==pin,"Khác hình D17")
    return pre


def origin(sequence,links):
    result = []
    for frame,trace in zip(sequence,links,strict=True):
        indices = [trace[r[0]][0] for r in frame]
        qa.check(len(indices)==len(set(indices))==len(trace),"Trùng hộp hoặc thiếu chỉ mục")
        result.append(indices)
    return result


def decode(cases,votes,ids):
    """Đổi phiếu về chỉ mục hàng cục bộ của đối chứng, không dùng ID bám."""
    pairs = []
    for case in cases:
        key,t,u = case["session"],case["t"],case["u"]
        n,m = len(ids[t]),len(ids[u])
        qa.check((case["left"],case["right"]) == (n,m),"Thay số hộp hai đầu")
        left,right = anchor.order(key,t,n),anchor.order(key,u,m)
        labels = anchor.parse(votes[str(case["case"])],n,m)
        pairs.extend((t,u,i,right[j] if isinstance(j,int) else j) for i,j in zip(left,labels,strict=True))
    return pairs


def vote_control(pairs,hits):
    s = Counter(correct=0,wrong=0,lacksMatch=0,noTargetAgrees=0,noTargetDiffers=0,noTargetNotScored=0,unknown=0)
    for t,u,i,j in pairs:
        if j=="?":
            s["unknown"] += 1
        elif j=="-":
            if i not in hits[t]:
                s["noTargetNotScored"] += 1
            else:
                s["noTargetDiffers" if hits[t][i] in hits[u].values() else "noTargetAgrees"] += 1
        elif i not in hits[t] or j not in hits[u]:
            s["lacksMatch"] += 1
        else:
            s["correct" if hits[t][i]==hits[u][j] else "wrong"] += 1
    qa.check(sum(s.values())==len(pairs),"Lệch đếm phiếu")
    return s


def visual(pairs,clean_ids,current_ids,series,duel):
    """Đối chiếu cùng nguồn detector của X00. Mất nguồn phải có cột riêng."""
    counts = Counter(origins=len(pairs),visible=0,missingSource=0,agrees=0,broken=0,other=0,
                     noTarget=0,noTargetMissing=0,linkedWithoutTarget=0,unknown=0,unknownDisagree=0,
                     wins=0,losses=0,ties=0)
    def target(rows,t,u,i):
        name = rows[t][i][0]
        destinations = [k for k,p in enumerate(rows[u]) if p[0]==name]
        qa.check(len(destinations)<=1,"Vượt ràng buộc một đối một")
        return destinations[0] if destinations else None
    for t,u,i,j in pairs:
        left = clean_ids[t][i]
        pos = current_ids[t].index(left) if left in current_ids[t] else None
        new = target(series,t,u,pos) if pos is not None else None
        old = target(duel,t,u,pos) if pos is not None else None
        if j=="?":
            counts.update(unknown=1,unknownDisagree=int(new!=old))
        elif j=="-":
            counts.update(noTarget=1,noTargetMissing=int(pos is None),linkedWithoutTarget=int(new is not None))
        else:
            counts["visible"] += 1
            right = clean_ids[u][j]
            if pos is None or right not in current_ids[u]:
                counts["missingSource"] += 1
                continue
            expected = current_ids[u].index(right)
            counts["agrees" if new==expected else "broken" if new is None else "other"] += 1
            counts["ties" if (new==expected)==(old==expected) else "wins" if new==expected else "losses"] += 1
    qa.check(counts["visible"]+counts["noTarget"]+counts["unknown"]==len(pairs) and
             counts["visible"]-counts["missingSource"]==counts["agrees"]+counts["broken"]+counts["other"]==
             counts["wins"]+counts["losses"]+counts["ties"],"Lệch mẫu số thị giác")
    return counts


def labelled(cases,reference,hits,rows):
    """Cặp tồn tại trong XML cả hai đầu. Phân biệt đổi mã, sai đích, thiếu đầu."""
    s = Counter(eligible=0,missing=0,same=0,changed=0,wrongLink=0,unmatchedLink=0,broken=0)
    for case in cases:
        t,u = case["t"],case["u"]
        a,b = {p:i for i,p in hits[t].items()},{p:i for i,p in hits[u].items()}
        dest = {r[0]:j for j,r in enumerate(rows[u])}
        qa.check(len(dest)==len(rows[u]) and a.keys()<=reference[t] and b.keys()<=reference[u],"Sai nhãn")
        for p in reference[t]&reference[u]:
            s["eligible"] += 1
            if p not in a or p not in b:
                s["missing"] += 1
                continue
            j = dest.get(rows[t][a[p]][0])
            if j==b[p]:
                s["same"] += 1
            else:
                s["changed"] += 1
                s["broken" if j is None else "wrongLink" if j in hits[u] else "unmatchedLink"] += 1
    qa.check(s["eligible"]==s["same"]+s["changed"]+s["missing"] and
             s["changed"]==s["broken"]+s["wrongLink"]+s["unmatchedLink"],"Lệch cặp có nhãn")
    return s


def infer(engine,video,boxes,rate,key):
    height = 360 if key.startswith("retail-") else 288
    scope = engine.observations.Scope("owner" if height==360 else "CAVIAR",key,"uncalibrated",
                                      "image-height-6",(1,),round(rate))
    local,links = engine.local_tracks(boxes,rate,False)
    batch = engine.frames(scope,{1:(local,links)},{1:(video.image_project(height),None)})
    rows,diag,times = engine.run(scope,batch,original_rate=rate)
    pred = {k:video.restore(local,v) for k,v in rows.items()}
    indices = origin(local,links)
    qa.check(diag["kept"]==sum(map(len,indices)) and diag["ticks"]==len(boxes) and
             pred["prior"]==video.real.restore(local,video.real.inputs(local,height)), "Lệch video")
    return pred,indices,diag,times,runtime.digest([local,links])


def assess(video,scoring,series,indices,cases,pairs,key,xml,baseline):
    clean,results = {},{}
    review = None
    labels = scoring.prefix(xml,key,len(series["clean"]["duel"])) if xml else None
    if labels:
        ref = [{int(item.get("id")) for item in f.findall("objectlist/object")} for f in labels]
    for test in CASES:
        pred = series[test]
        stats = scoring.single(pred,xml,key)
        if test=="clean":
            qa.check(stats==baseline,"Khác điểm X01 "+key)
        arm_results = {}
        if labels:
            people,hits = scoring.box_links(labels,pred["duel"][:len(labels)])
            if test=="clean":
                review = vote_control(pairs,hits)
        for arm in ARMS:
            s = stats[arm]
            score = dict(score=s)
            if labels:
                track = pred[arm][:len(labels)]
                ev = scoring.events([[dict(id=p[0]) for p in f] for f in track],hits)
                qa.check(s["IDSW"]==sum(sum(v.values()) for v in ev.values()),"Lệch số đổi")
                if test=="clean":
                    clean[arm] = ev
                score.update(anchors=labelled(cases,ref,hits,track),versusClean=scoring.paired(clean[arm],ev,people),
                             adjacentChanges=sum(ev["adjacent"].values()),gapChanges=sum(ev["gap"].values()))
            else:
                score["visual"] = visual(pairs,indices["clean"],indices[test],pred[arm],pred["duel"])
            arm_results[arm] = score
        results[test] = arm_results
    return dict(cases=results,control=review)

def run(root,out):
    qa.check(out.resolve().is_relative_to(root.resolve()) and
             root.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Chỉ lưu ở thư mục cache mới")
    engine,trace = factors.start(False)
    scoring = trace.scoring
    from . import transfer_video as video
    from scripts.g04_history_latency import peak_bytes
    start = perf_counter()
    out.mkdir(exist_ok=False,parents=True)
    def config():
        extra = (qa,trace,anchor,factors,video,video.capture,video.real,video.DEV)
        return dict(pipeline=scoring.config(Path(__file__),"video",extra),policy=runtime.pin(anchor.POLICY),
                    seed=anchor.SEED,source=factors.VIDEO,parent=anchor.X01,scores=qa.VIDEO,
                    cases=CASES,arms=ARMS,pre=PRE,votes=VOTES,release=False)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    pre = get_schedule(root)
    original = runtime.verify(root/"X01a/seal.json",anchor.X01)
    index,files = video.checked(root/"X00a",factors.VIDEO)
    views = {k:[c for c in pre["cases"] if c["session"]==k] for k in pre["local"]}
    qa.check(views.keys()==original["predictions"].keys() and len(views)==15 and
             original["source"]==factors.VIDEO,"Lệch tập video")
    rows,indices,info,timings,stamps = {},{},{},{},{}
    for key,cases in views.items():
        predictions,links,details,times,hashes = {},{},{},{},{}
        boxes = video.detections(root/"X00a",files,index,key)
        rate = Fraction(index[key]["rate"])
        qa.check([(c["t"],c["u"]) for c in cases]==list(anchor.anchors(key,len(boxes),rate)),
                 "Khác mốc D17")
        for test,millis in CASES.items():
            current,n = anchor.blank(key,boxes,rate,Fraction(millis,1000)) if millis else (boxes,0)
            pred,ids,meta,times[test],local = infer(engine,video,current,rate,key)
            if test=="clean":
                scoring.verify(pred,original["predictions"][key])
                qa.check(pre["local"][key]==local,"Sai hộp đã xem")
            pins = scoring.pins(pred)
            qa.check(pins["duel"]==pins["G04"] and meta["duelInterventions"]==0,"Đổi G04")
            predictions[test] = pred
            links[test] = ids
            details[test] = dict(ticks=len(boxes),hiddenFrames=n,local=local,indices=runtime.digest(ids),
                                 kept=meta["kept"],detector=sum(map(len,current)),
                                 hiddenBoxes=sum(map(len,boxes))-sum(map(len,current)))
            hashes[test] = pins
        rows[key],indices[key],info[key],timings[key],stamps[key] = predictions,links,details,times,hashes
        print("Xong ba điều kiện",key,flush=True)
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=stamps,diagnostics=info,release=False))
    print("Đã khóa",seal,flush=True)
    marks = runtime.verify(root/"EXT-D17-votes.json",VOTES)
    qa.check(marks["pages"]==PRE and not marks["release"] and not marks["groundTruth"] and
             set(marks["marks"])=={str(i) for i in range(1,87)},"Khác phiếu")
    old = runtime.verify(root/"X01a/metrics.json",qa.VIDEO)
    qa.check(old["seal"]==anchor.X01,"Sai đối chứng")
    results = {}
    for key,cases in views.items():
        local = indices.pop(key)
        pred = rows.pop(key)
        def verify():
            for test in CASES:
                scoring.verify(pred[test],stamps[key][test])
                qa.check(runtime.digest(local[test])==info[key][test]["indices"],"Thay đổi dấu vết")
        verify()
        pairs = decode(cases,marks["marks"],local["clean"])
        results[key] = assess(video,scoring,pred,local,cases,pairs,key,video.labels(key),old["scores"][key])
        verify()
        print("Đã chấm",key,flush=True)
    qa.check(runtime.pin(out/"seal.json")==seal and cfg==config() and runtime.pin(root/"EXT-D17-votes.json")
             ==VOTES,"Khác nguồn sau chấm")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-start,peakProcessBytes=peak_bytes(),timings=timings))
    print(runtime.write(out/"metrics.json",dict(seal=seal,sessions=results,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
