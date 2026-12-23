"""EXT-D21. Mất detection ngay trước, đúng và sau giới hạn giữ tracklet."""
import argparse
from collections import Counter
from fractions import Fraction
from pathlib import Path
from time import perf_counter
from . import runtime, transfer_check as qa, transfer_factors as factors, transfer_interruptions as gap

POLICY = qa.REPORT/"EXTERNAL_MECHANISM_PROTOCOL.md"
D18 = "1a77f698fcccea812f3c3054eabb4ff3fda637c59ce4f67c4444536bda51e44c"
OFFSETS = {"below":-1,"at":0,"above":1}
CLIPS = tuple("retail-"+str(i) for i in range(1,5))


def limits(bt,hz):
    """Tái lập điều kiện X01 trên một hộp tổng hợp cố định và hai khung lấy lại."""
    cfg = bt.ByteTrackConfig(new_track_threshold=.45,match_threshold=.85,nominal_frame_rate=float(hz))
    memory = bt.ByteTrack(cfg).max_time_lost
    qa.check(memory>1,"Liên kết quá ngắn")
    records = {}
    for case,offset in OFFSETS.items():
        tr = bt.ByteTrack(cfg)
        observed = []
        removed = []
        for t in range(4+memory+offset):
            data = [bt.Detection(str(t),(10.,10.,30.,70.),.9)] if t<2 or t>=2+memory+offset else []
            output = tr.update(t,data)
            removed.extend(t-1 for p in output if p.state=="TERMINATED")
            observed.append([p.local_track_id for p in output if p.state=="ACTIVE"])
        qa.check(len(observed[1])==len(observed[-1])==1,"Hộp kiểm bị mất")
        records[case] = dict(same=observed[1]==observed[-1],removedAt=removed)
        qa.check(records[case]["same"]==(offset<=0) and removed==([memory+1] if offset>0 else []),
                 "Giả thuyết hết hạn sai trên mẫu tổng hợp")
    return memory,records


def dropout(boxes,cases,n):
    disabled,spans = set(),[]
    for v in cases:
        t,u = v["t"],v["u"]
        start = (t+u-n+1)//2
        stop = start+n
        qa.check(0<=t<start<stop<=u<len(boxes) and (not spans or spans[-1][1]<start),
                 "Khoảng ẩn không hợp lệ")
        disabled.update(range(start,stop))
        spans.append((start,stop))
    qa.check(len(disabled)==len(cases)*n and not any(v[k] in disabled for v in cases for k in ("t","u")),
             "Mất đầu cửa sổ")
    return [[] if t in disabled else f for t,f in enumerate(boxes)],spans


def edge_counts(series,spans):
    totals = Counter(windows=0,left=0,right=0,shared=0,bridged=0)
    for start,stop in spans:
        qa.check(not any(series[start:stop]),"Vẫn còn nguồn giữa đoạn trống")
        a,b = [{v[0] for v in series[t]} for t in (start-1,stop)]
        qa.check((len(a),len(b))==(len(series[start-1]),len(series[stop])),"Lặp mã")
        totals.update(windows=1,left=len(a),right=len(b),shared=len(a&b),bridged=int(bool(a&b)))
    return dict(totals)


def run(root,out):
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts.g04_history_latency import peak_bytes
    out.mkdir(exist_ok=False,parents=True)
    begin = perf_counter()
    _,_,parent,control = qa.pair(root,"EXT-D18a","EXT-D18b",D18)
    pre = gap.get_schedule(root)
    index,files = video.checked(root/"X00a",factors.VIDEO)
    groups = {k:[c for c in pre["cases"] if c["session"]==k] for k in CLIPS}
    scoring = trace.scoring

    def config():
        extra = (qa,trace,gap,gap.anchor,factors,video,video.capture,video.real,video.DEV)
        return dict(pipeline=scoring.config(Path(__file__),"video",extra),policy=runtime.pin(POLICY),
                    parent=D18,votes=gap.VOTES,source=factors.VIDEO,seed=22012,offsets=OFFSETS,
                    arms=gap.ARMS,release=False)

    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    diagnostics,timing,pins,cache = {},{},{},{}
    for key,cases in groups.items():
        hz = Fraction(index[key]["rate"])
        memory,synth = limits(engine.bytetrack,hz)
        boxes = video.detections(root/"X00a",files,index,key)
        qa.check(len(cases)==16 and [(c["t"],c["u"]) for c in cases]==list(
                 gap.anchor.anchors(key,len(boxes),hz)),"Khác lịch")
        timing[key] = {}
        outputs,meta,proof = {},{},{}
        for test,offset in {"clean":None,**OFFSETS}.items():
            n = memory+offset if offset is not None else 0
            current,spans = dropout(boxes,cases,n) if n else (boxes,[])
            pred,ids,detail,timing[key][test],local = gap.infer(engine,video,current,hz,key)
            baseline = "clean" if n==0 else "loss1000" if n==gap.anchor.nearest(hz) else None
            proof[test] = scoring.pins(pred)
            fingerprint = dict(ticks=len(boxes),hiddenFrames=n*len(cases),local=local,indices=runtime.digest(ids),
                               kept=detail["kept"],detector=sum(map(len,current)),
                               hiddenBoxes=sum(map(len,boxes))-sum(map(len,current)))
            if baseline:
                qa.check(proof[test]==parent["predictions"][key][baseline] and
                         fingerprint==parent["diagnostics"][key][baseline],"Đổi D18")
            observed = edge_counts(pred["prior"],spans)
            qa.check(test!="above" or observed["shared"]==0,"Còn mã cục bộ qua thời hạn")
            meta[test] = dict(fingerprint,n=n,baseline=baseline,localEdges=observed)
            outputs[test] = pred,ids
            print("Đã kiểm nguồn",key,test,n,flush=True)
        qa.check(sum(r["baseline"]=="loss1000" for r in meta.values())==1,"Thiếu đối chứng 1 giây")
        diagnostics[key] = dict(rate=str(hz),memory=memory,synthetic=synth,cases=meta)
        pins[key],cache[key] = proof,outputs
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=pins,diagnostics=diagnostics,release=False))
    print("Đã khóa",seal,flush=True)
    marks = runtime.verify(root/"EXT-D17-votes.json",gap.VOTES)
    qa.check(marks["pages"]==gap.PRE and not marks["groundTruth"] and not marks["release"],"Khác phiếu")
    scores = {}
    for key,series in cache.items():
        clean_ids = series["clean"][1]
        pairs = gap.decode(groups[key],marks["marks"],clean_ids)
        scores[key] = {}
        for test,(pred,ids) in series.items():
            scoring.verify(pred,pins[key][test])
            meta = diagnostics[key]["cases"][test]
            qa.check(runtime.digest(ids)==meta["indices"],"Thay vị trí nguồn")
            values = {a:gap.visual(pairs,clean_ids,ids,pred[a],pred["duel"]) for a in gap.ARMS}
            if meta["baseline"]:
                old = control["sessions"][key]["cases"][meta["baseline"]]
                qa.check(all(values[a]==old[a]["visual"] for a in values),"Lệch phiếu D18")
            scoring.verify(pred,pins[key][test])
            scores[key][test] = values
    qa.check(cfg==config() and seal==runtime.pin(out/"seal.json"),"Thay niêm phong")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),timings=timing))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
