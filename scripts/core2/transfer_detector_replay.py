"""EXT-D19. Liên kết sau ByteTrack trên hai bộ hộp khóa của MOT20-03."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import subprocess
import sys
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_crowd as crowd, transfer_factors as factors
from . import transfer_hota as te

POLICY = qa.REPORT/"EXTERNAL_ATTRIBUTION_PROTOCOL.md"
PIN_A = "94642cd0b695b6b637b53fc47ad5239daaea498385e74d3f46095b6f590b7eb7"
SEALED_X = "970eb06214f21e176030151db294262bd2abac522bb48c500175eb411f3cd99c"
D16 = "d3c009be6af03caa9c4cddcf33ed3c5a0a3a710ed34c3f3b84649fe33a199a54"
PAIRS = {"K19":"K14R","duel_K19":"duel"}


def support(rows,hits):
    by_person,by_code = defaultdict(Counter),defaultdict(Counter)
    for frame,matched in zip(rows,hits,strict=True):
        qa.check(len(matched)==len(set(matched.values())) and set(matched)<=set(range(len(frame))) and
                 len(frame)==len({v["id"] for v in frame}),"Quan hệ không đơn trị")
        for j,person in matched.items():
            name = frame[j]["id"]
            by_person[person][name] += 1
            by_code[name][person] += 1

    def minority(bank):
        return sum(v.total()-max(v.values()) for v in bank.values())

    return dict(matched=sum(v.total() for v in by_person.values()),codes=len(by_code),
                covered=len(by_person),mixed=sum(len(v)>1 for v in by_code.values()),
                minorityByCode=minority(by_code),split=sum(len(v)>1 for v in by_person.values()),
                minorityByPerson=minority(by_person))


def read_x():
    """Nạp SS-EXT20 trong tiến trình CPU gốc để giữ nguyên bản chốt thư viện."""
    from scripts import abcd_local as local, real_local_check as prior
    qa.check(prior.PIN20==SEALED_X==runtime.pin(prior.ext.SEAL) and
             prior.ext.source.PIN==crowd.MANIFEST,"Sai SS-EXT20")
    frames = local.get("mot","x")
    json.dump(frames,sys.stdout,allow_nan=False,separators=(",",":"))


def inputs(engine,local,expected):
    _,raw_c,c,tracks_c = crowd.history(engine.wild.cap,local)
    a = runtime.verify(crowd.ABCD/"mot-A.seal",PIN_A)
    old = runtime.verify(crowd.ABCD/"mot-A.json",a["sha"])
    qa.check(a["driver"]==c["driver"] and a["tracker"]==c["tracker"] and
             old["fps"]==25 and old["source"]=="mot" and old["arm"]=="A","Đổi nguồn A")
    child = subprocess.run([sys.executable,"-X","utf8","-B","-m","scripts.core2.transfer_detector_replay",
                            "--read-x"],check=True,stdout=subprocess.PIPE,cwd=runtime.ROOT)
    raw = json.loads(child.stdout)
    qa.check(runtime.digest(raw)==old["detections"] and c["sha"]==expected["local"] and
             runtime.digest(raw_c)==expected["detections"],"Sai hộp A hoặc C")
    return {"A":(raw["one"],old["local"]["one"],a["sha"]),"C":(raw_c,tracks_c,c["sha"])}


def score(series,scoring,scorer,mot,video,diag,old,control):
    gt = mot.source.reference()
    mask,hits,people = crowd.population(scorer,gt,series["prior"])
    qa.check(len(people)==163 and sum(len(ids) for ids,_,_ in mask)==44653 and
             sum(mark==cls==1 and vis==0 for f in gt.values() for _,mark,cls,vis in f.values())==430,
             "Sai số hộp đích")
    points = {k:[[dict(id=p[0],box=p[1:5]) for p in f] for f in seq] for k,seq in series.items()}
    events = {a:scoring.events(rows,hits) for a,rows in points.items()}
    results = {}
    for arm,seq in series.items():
        frames = crowd.comparisons(seq,series["prior"],mask)
        box = mot.evaluate(seq)
        summary = support(points[arm],hits)
        qa.check(box["tp"]==summary["matched"] and box["active"]==diag["kept"]
                 and box["retained"]==sum(len(ids) for _,ids,_ in frames)
                 and box["IDSW"]==sum(sum(v.values()) for v in events[arm].values()),
                 "Lệch BOX-T")
        metrics = te.summary(te.evaluate(frames,dict(box,active=box["retained"])))
        row = dict(box=box,trackeval=metrics,people=len(people),issued=video.real.stats(seq)["issued"],
                   vsDuel=scoring.paired(events["duel"],events[arm],people))
        if control:
            qa.check(row==control[arm],"Khác kết quả D16")
        if arm=="prior":
            qa.check(all(old[k]==v for k,v in box.items()) and
                     all(abs(metrics[k]-old["hota"][k])<te.EPS for k in ("HOTA","DetA","AssA")),
                     "Khác kết quả local đóng băng")
        else:
            qa.check(all(box[k]==old[k] for k in ("active","retained","ignored","tp","fp","fn","Frag")),
                     "Đổi mặt nạ")
        row["support"] = summary
        if arm in PAIRS:
            parent = PAIRS[arm]
            edges = scoring.edge_quality(points[parent],points[arm],hits)
            qa.check(all(edges[k]["total"]==diag[arm][k] for k in ("added","removed")),
                     "Lệch số cạnh nối")
            row.update(edges=edges,parent=parent,vsParent=scoring.paired(events[parent],events[arm],people))
        print(arm,round(box["IDF1"],6),round(metrics["HOTA"],6),summary["mixed"],flush=True)
        results[arm] = row
    return results


def run(root,out):
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts import abcd_local as local, abcd_mot as mot, dense_mot_eval as scorer, real_local_check
    from scripts import mot17_trackeval_compat as compat
    from scripts.g04_history_latency import peak_bytes
    scoring = trace.scoring
    first,_,expected,control = qa.pair(root,"EXT-D16a","EXT-D16b",D16)
    qa.check(first["seal"]=="cd5a95549401bbe814a1a72699a9d4dc507c903d052c70f1f620de47664b87df" and
             runtime.verify(mot.source.MANIFEST,crowd.MANIFEST)["license"]=="CC-BY-NC-SA-3.0","Sai D16")

    def config():
        libs = (qa,trace,factors,crowd,video,te,compat,local,mot,mot.source,scorer,scorer.ap,scorer.h,
                real_local_check.ext,real_local_check.ext.detector)
        return dict(pipeline=scoring.config(Path(__file__),"MOT20-03",libs),policy=runtime.pin(POLICY),
                    local=dict(A=PIN_A,C=crowd.LOCAL),y=crowd.HISTORIC,x=SEALED_X,parent=D16,
                    scores=crowd.SCORES,seed=22012,manifest=crowd.MANIFEST,trackeval=te.SOURCE,
                    fixture=te.FIXTURE,pairs=PAIRS,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    policy = runtime.write(out/"config.json",cfg)
    start = perf_counter()
    pins,diag,pred,meta,times = {},{},{},{},{}
    for key,(raw,tracks,local_pin) in inputs(engine,local,expected).items():
        rows,links = engine.local_tracks(raw,25,False)
        qa.check(rows==tracks and len(raw)==500,"Khác ByteTrack cũ")
        scope = engine.observations.Scope("MOT20","03-1-500","uncalibrated","image-height-6",(1,),25)
        batch = engine.frames(scope,{1:(rows,links)},{1:(video.image_project(880),None)})
        results,info,times[key] = engine.run(scope,batch,original_rate=25)
        pred[key] = {a:video.restore(rows,results[a]) for a in crowd.ARMS}
        qa.check(pred[key]["prior"]==video.real.restore(rows,video.real.inputs(rows,880)) and
                 info["ticks"]==500 and info["kept"]==sum(map(len,tracks)),"Đổi nguồn")
        diag[key] = info
        meta[key] = dict(local=local_pin,detections=runtime.digest(raw),raw=sum(map(len,raw)))
        pins[key] = scoring.pins(pred[key])
        print("Đã phát lại",key,info["kept"],flush=True)
    qa.check(diag["C"]==expected["diagnostics"] and pins["C"]==expected["predictions"],"Khác D16")
    seal = runtime.write(out/"seal.json",dict(policy=policy,predictions=pins,diagnostics=diag,
                                              inputs=meta,release=False))
    print("Đã khóa",seal,flush=True)
    previous = runtime.verify(crowd.ABCD/"mot-results.json",crowd.SCORES)
    scores = {}
    for key,series in pred.items():
        qa.check(previous["seals"][key]==meta[key]["local"],"Sai biên nhận đầu vào")
        scoring.verify(series,pins[key])
        scores[key] = score(series,scoring,scorer,mot,video,diag[key],previous["results"][key],
                            control["scores"] if key=="C" else None)
        scoring.verify(series,pins[key])
    qa.check(cfg==config() and runtime.pin(out/"seal.json")==seal,"Thay đổi cấu hình")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-start,peakProcessBytes=peak_bytes(),
                                         timings=times))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,release=False)))


if __name__=="__main__":
    if sys.argv[1:]==["--read-x"]:
        read_x()
    else:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("root",type=Path)
        parser.add_argument("out",type=Path)
        run(**vars(parser.parse_args()))
