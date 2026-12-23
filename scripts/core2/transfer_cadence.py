"""EXT-D15. Tác động của nhịp lấy mẫu trước hoặc sau ByteTrack trên CITIC-MTMC."""
import argparse
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

from . import runtime, transfer_check as qa, transfer_factors as factors, transfer_hall as hall

POLICY = qa.REPORT/"EXTERNAL_STRESS_PROTOCOL.md"
CASES = {"native25": (25, "native"),
         **{where+str(f): (f, where) for f in (5,2,1) for where in ("after","before")}}
ARMS = ("duel","fixed","K01R","K07","K14R","K19")
RATE = 25
ONLINE = ARMS[:3]


def schedule(length, hz):
    """Chỉ số gốc gần k/hz, làm tròn nửa lên, trong miền quan sát nguồn."""
    qa.check(type(length) is int and length > 0 and type(hz) is int and 0 < hz <= RATE,
             "Độ dài hoặc nhịp không hợp lệ")
    index = [(2*RATE*k + hz)//(2*hz) for k in range(1+(length-1)*hz//RATE)]
    qa.check(index[0] == 0 and index[-1] < length and index == sorted(set(index))
             and all(2*abs(i*hz-k*RATE) <= hz for k,i in enumerate(index)), "Sai đồng hồ lấy thưa")
    return index


def select(rows, index):
    qa.check(index and all(type(i) is int for i in index) and index == sorted(set(index))
             and 0 <= index[0] and index[-1] < len(rows), "Chỉ số ngoài miền, lặp hoặc đảo mốc")
    return [rows[i] for i in index]


def common_positions(index, length):
    aligned = [k for k,t in enumerate(index) if not t % RATE]
    qa.check(select(index,aligned) == list(range(0,length,RATE)), "Thiếu mốc chung hoặc sai gốc")
    return aligned


def views(engine, detectors, full, hz, where, index):
    qa.check(where in ("native","before","after") and (hz == RATE) == (where == "native")
             and detectors.keys() == full.keys(), "Chế độ lấy thưa không hợp lệ")
    result = {}
    for c, boxes in detectors.items():
        local, links = full[c]
        qa.check(len(local) == len(links) == len(boxes) and index == schedule(len(boxes),hz),
                 "Khác đồng hồ hai camera")
        if where == "before":
            result[c] = engine.local_tracks(select(boxes,index),hz,False)
        else:
            result[c] = select(local,index), select(links,index)
        traces, assignments = result[c]
        for frame,keys,t in zip(traces,assignments,index,strict=True):
            ids = [s[0] for s in frame]
            used = [v[0] for v in keys.values()]
            qa.check(len(ids) == len(set(ids)) and set(ids) == keys.keys()
                     and len(set(used)) == len(used) and all(0 <= d < len(boxes[t]) for d in used),
                     "Liên kết local không truy được về mốc gốc")
    return result


def online(engine, scope, batches, floor):
    """Chỉ chạy nhánh trực tuyến. Giữ nguyên miền >=2 Hz của bộ xử lý hậu kỳ."""
    start = perf_counter()
    tracker = engine.pipeline.Pipeline(scope, engine.stream.ARMS["control"], lambda groups,_: [0.]*len(groups))
    live, data = [], []
    cameras = {str(c):engine.Counter() for c in scope.cameras}
    for t,batch in enumerate(batches):
        live.append(tracker.step(t,batch).points())
        data.append({o.sample.token:o for o in batch})
        for o in batch:
            c = cameras[str(o.sample.camera)]
            c["observed"] += 1
            c["projected" if o.sample.xy is not None else "outside"] += 1
    base = engine.prior([engine.fusion.group(z) for z in engine.observed(data)],scope.fps,floor)
    duel,actions = engine.wild.model.replay(base,scope.fps,{},"duel")
    engine.k05.immutable(base,duel)
    result = dict(duel=duel,fixed=engine.fixed_manager(scope,base,data),K01R=live)
    for rows in result.values():
        engine.verify_sources(rows,data)
    meta = dict(cameras=cameras,ticks=len(data),kept=sum(v["projected"] for v in cameras.values()),
                duelInterventions=len(actions))
    return result,meta,dict(onlineSeconds=perf_counter()-start)


def preview(shared):
    return [(a,round(shared[a]["idf1"],4),shared[a]["fn"]) for a in ("duel","K01R","K14R") if a in shared]


def score(seq, truth, hz, inside, where, scoring, people):
    scores = scoring.floor(seq, truth, hz, inside=inside)
    for k, metrics in scores.items():
        independent = hall.assess(seq[k],truth,inside,where,scoring,people)
        qa.check(all(metrics[f] == independent[f] for f in (
            "idf1","idtp","reference","predicted","tp","fp","fn","switches","changesAfterGap")),
            "Lệch bộ chấm theo người của D9")
        metrics["byActor"] = independent["people"]
    return scores


def run(root,out):
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts.g04_history_latency import peak_bytes
    scoring = trace.scoring
    base,subset,pin,old = factors.BASE["citic"]
    parent = runtime.verify(root/base/"seal.json",pin)
    qa.check(video.HALL.cams == ["HallSeg","HallWide"] and video.HALL.ticks == 4087 and
             parent["source"] == factors.VIDEO, "Sai nguồn CITIC")
    length = video.HALL.ticks
    def config():
        extra = (qa,trace,factors,hall,video,video.capture,video.citic,video.real,video.HALL)
        return dict(pipeline=scoring.config(Path(__file__),"citic",extra), policy=runtime.pin(POLICY),
                    parent=pin,scores=old,seed=22012,cases=CASES,arms=ARMS,oneHz=ONLINE,
                    source=factors.VIDEO,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    start = perf_counter()
    filespec, files = video.checked(root/"X00a",factors.VIDEO)
    detectors = {c:video.detections(root/"X00a",files,filespec,key)[:length]
                 for c,key in enumerate(video.HALL.cams,1)}
    original = {c:engine.local_tracks(boxes,RATE,False) for c,boxes in detectors.items()}
    rig = video.rig_hall()
    proj = {i:(cam.observe,cam.plane) for i,cam in rig.items()}
    rows, info, pins, schedules, timings = {}, {}, {}, {}, {}
    for key,(hz,where) in CASES.items():
        index = schedule(length,hz)
        common = common_positions(index,length)
        streams = views(engine,detectors,original,hz,where,index)
        scope = engine.observations.Scope("CITIC-MTMC","capture3-"+subset,video.capture.HALL_MANIFEST,
                                          "publisher-floor",(1,2),hz)
        with patch.object(engine.fusion,"on_floor",video.citic_floor):
            if hz == 1:
                seq,meta,timings[key] = online(engine,scope,engine.frames(scope,streams,proj),video.citic_floor)
            else:
                seq,meta,timings[key] = engine.run(scope,engine.frames(scope,streams,proj),floor=video.citic_floor)
            if hz == 2:
                check,partial,_ = online(engine,scope,engine.frames(scope,streams,proj),video.citic_floor)
                scoring.verify(check,scoring.pins({a:seq[a] for a in ONLINE}))
                qa.check(all(meta[k] == v for k,v in partial.items()), "Lệch đường chấm trực tuyến")
        if where == "native":
            scoring.verify(seq,parent["predictions"][subset])
            qa.check(dict(meta,linkage="detector") == parent["diagnostics"][subset], "Khác đầu vào X02")
        qa.check(meta["ticks"] == len(index) and all(
            meta["cameras"][str(c)]["observed"] == sum(map(len,pair[0])) for c,pair in streams.items()),
            "Sai số hộp cục bộ")
        schedules[key] = dict(index=runtime.digest(index), common=runtime.digest(select(index,common)),
                              ticks=len(index), detector=sum(len(d[t]) for d in detectors.values() for t in index),
                              originalLast=index[-1], commonTicks=len(common), streams=runtime.digest(streams))
        info[key] = meta
        rows[key] = {k:seq[k] for k in (ONLINE if hz == 1 else ARMS)}
        pins[key] = scoring.pins(rows[key])
        print("Đã chạy",key,len(index),meta["kept"],flush=True)
    seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=pins,diagnostics=info,
                         clocks=schedules,release=False))
    print("Đã khóa",seal,flush=True)

    inside, truth = video.roi_and_labels()
    people = sorted({p["id"] for f in truth for p in f})
    targets = select(truth, schedule(length,1))
    qa.check(len(truth) == length and len(people) == 2 and len(targets) == 164, "Đổi nhãn sảnh")
    def coverage(p):
        return sum(video.HALL.cv.pointPolygonTest(cam.polygon,(p["x"],p["y"]),False)>=0 for cam in rig.values())
    previous = runtime.verify(root/base/"metrics.json",old)
    qa.check(previous["seal"] == pin, "Đổi đầu ra X02")
    results = {}
    for key,(hz,where) in CASES.items():
        seq = rows.pop(key)
        scoring.verify(seq,pins[key])
        index = schedule(length,hz)
        common = common_positions(index,length)
        refs = select(truth,index)
        qa.check(select(refs,common) == targets, "Khác nhãn trên mốc chung")
        sample = {a:select(v,common) for a,v in seq.items()}
        scores = score(seq,refs,hz,inside,coverage,scoring,people)
        shared = score(sample,targets,1,inside,coverage,scoring,people)
        if where == "native":
            for k,item in scores.items():
                qa.check({a:b for a,b in item.items() if a!="byActor"} == previous["scores"][subset][k],
                         "Sai điểm X02 "+k)
        if hz == 1:
            qa.check(shared == scores, "Lệch mốc một giây")
        results[key] = dict(sampled=scores,shared=shared)
        scoring.verify(seq,pins[key])
        print(key,preview(shared),flush=True)
    qa.check(config()==cfg and runtime.pin(out/"seal.json")==seal, "Đổi mã hoặc niêm phong")
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-start,timings=timings))
    print(runtime.write(out/"metrics.json",dict(seal=seal,cases=results,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
