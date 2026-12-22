"""EXT-D1. Tách ảnh hưởng của thành phần nhóm, ước lượng tâm và cách gán ID."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

from . import runtime

VIDEO = "3b2aeadcb42570e8a2de20475509f2a9b534f10fe347ecef3552fe5a84cb0398"
PROOF = "a95460fe164e3b417dc8f52845710b817ea36e60152d8e3c46597793e2acee0b"
PROTOCOL = runtime.ROOT/"reports/research/core2_20261222/EXTERNAL_DIAGNOSTICS.md"
BASE = {
    "citic": ("X02a", "CITIC-Y9", "c4c0f4bff3d695d1e50cefcc5a9fbeaf5f1172a213783e0b2c4de11b2c329859",
              "86cf5b8b0f4e1b2adbcc8f76b9cde6bdc364ae481feb878b8c9caabadaffb102"),
    "wild": ("X03a", "full", "27858a9528b99709534c2cc059bf8fdbd01291d005465794bce5b5c3dc4f40f5",
             "2620162f3a4d143c6a4ea90f6776c66c9b286d72a5d19bf37b193fa1e91d9f37"),
}
CORNERS = {"legacy_mean":("duel","fixed","legacy_mean_filtered"),
           "legacy_robust":("legacy_robust_duel","legacy_robust_raw","legacy_robust_filtered"),
           "graph_mean":("graph_mean_duel","graph_mean_raw","graph_mean_filtered"),
           "graph_robust":("graph_robust_duel","graph_robust_raw","K01R")}


def start(gpu):
    if gpu:
        if os.environ.get("SMARTSTORE_FORBID_MODEL_INFERENCE"):
            raise RuntimeError("Không cho phép chạy detector")
        visible = os.environ.get("CUDA_VISIBLE_DEVICES")
        from scripts import abcd_capture as cap
        if not cap.torch.cuda.is_available():
            raise RuntimeError("Thiếu GPU")
        cap.torch.cuda.init()
    from . import transfer_engine as engine, transfer_trace as trace
    if gpu:
        if visible is None:
            os.environ.pop("CUDA_VISIBLE_DEVICES",None)
        else:
            os.environ["CUDA_VISIBLE_DEVICES"] = visible
    engine.wild.torch.set_num_threads(1)
    engine.wild.cv.setNumThreads(1)
    engine.wild.torch.manual_seed(22012)
    engine.wild.torch.backends.cudnn.allow_tf32 = False
    return engine,trace


@contextmanager
def source(root,part,engine,source_seal):
    if part == "citic":
        from . import transfer_video as v
        index, files = v.checked(root/"X00a",VIDEO)
        if source_seal["source"] != VIDEO:
            raise ValueError("Khác detector")
        streams = {i:engine.local_tracks(v.detections(root/"X00a",files,index,key)[:v.HALL.ticks],25,False)
                   for i,key in enumerate(v.HALL.cams,1)}
        scope = engine.observations.Scope("CITIC-MTMC","capture3-CITIC-Y9",v.capture.HALL_MANIFEST,
                                          "publisher-floor",(1,2),25)
        proj = {i:(cam.observe,cam.plane) for i,cam in v.rig_hall().items()}
        with patch.object(engine.fusion,"on_floor",v.citic_floor):
            yield scope,streams,proj,v.citic_floor,lambda: (*v.roi_and_labels(),None),{}
    else:
        from . import transfer_wild as w, transfer_integrity as io
        impl = engine.wild
        archive = impl.zipper.ZIP
        ticks = list(range(0,2000,5))
        with io.verified(archive,root/"EXT-CRC",PROOF) as audit, w.reader(archive,impl.zipper) as read:
            rig = {c:impl.geometry(read,name) for c,name in impl.CAMS.items()}
            calibration = runtime.digest({k:[h.tolist() for h in v] for k,v in rig.items()})
            boxes = impl.detect(read,ticks)
            if source_seal["calibration"] != calibration or source_seal["detections"] != runtime.digest(boxes):
                raise ValueError("Khác detector hoặc hiệu chuẩn")
            cams = {int(c[1:]):c for c in impl.CAMS}
            scope = engine.observations.Scope("WILDTRACK","full",calibration,"wildtrack-m",tuple(cams),impl.HZ)
            streams = {i:engine.local_tracks(boxes[c],impl.HZ,True) for i,c in cams.items()}
            proj = {i:((lambda row,m=rig[c]:impl.project(m,row)),w.planes(impl,rig[c])) for i,c in cams.items()}
            def labels():
                items = [json.loads(read(f"annotations_positions/{t:08d}.json")) for t in ticks]
                truth = [[dict(id=str(p["personID"]), x=x, y=y) for p in row
                          for x,y in [impl.wt.coords(p["positionID"])]] for row in items]
                if any(len({p["id"] for p in r}) != len(r) for r in truth):
                    raise ValueError("Lặp người trong nhãn")
                return lambda _:True,truth,items
            yield scope,streams,proj,impl.floor,labels,audit


def groups(engine,scope,data):
    """Tái tạo đúng tâm legacy bằng np.average và đúng thứ tự nguồn của cả hai nhánh."""
    direct = engine.graph.Graph(scope)
    legacy, current, fallbacks = [], [], 0
    for t,(samples,obs) in enumerate(zip(data,engine.observed(data),strict=True)):
        legacy.append([engine.graph.fuse([samples[key] for key in tokens],robust=False,center=tuple(map(float,xy)))
                       for xy,tokens in engine.fusion.group(obs)])
        now, _, solution = direct.step(t,tuple(samples.values()))
        current.append(now)
        fallbacks += solution.fallback
    def refusion(rows,robust):
        return [[engine.graph.fuse(g.members,robust=robust) for g in row] for row in rows]
    return dict(legacy_mean=legacy,legacy_robust=refusion(legacy,True),
                graph_mean=refusion(current,False),graph_robust=current), fallbacks


def factorial(engine,trace,scope,data,floor):
    rows, logs = {}, {}
    inputs, fallbacks = groups(engine,scope,data)
    for label,(duel,raw,filtered) in CORNERS.items():
        seq = inputs[label]
        grouped = [[(engine.wild.np.asarray(g.xy),g.sources) for g in frame] for frame in seq]
        old = engine.prior(grouped,scope.fps,floor)
        rows[duel] = engine.wild.model.replay(old,scope.fps,{},"duel")[0]
        model = trace.Probe(scope)
        actual, smooth, tape = [], [], []
        for t,batch in enumerate(seq):
            decisions, state = model.trace(t,batch,actual[-1] if t else [])
            actual.append([d.point() for d in decisions])
            smooth.append([d.point(smoothed=True) for d in decisions])
            tape.append(state)
        engine.k05.immutable(old,rows[duel])
        engine.k05.immutable(old,actual)
        rows[raw],rows[filtered] = actual,smooth
        logs[raw] = logs[filtered] = tape
    for r in rows.values():
        engine.verify_sources(r,data)
    return rows,logs,fallbacks


def run(root,out,part):
    engine,trace = start(part == "wild")
    from . import transfer_video, transfer_wild, transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    scoring = trace.scoring
    baseline, subset, sha, previous_metrics = BASE[part]
    parent = runtime.verify(root/baseline/"seal.json",sha)
    def config():
        extra = (transfer_video,transfer_wild,transfer_integrity,transfer_video.capture,
                 transfer_video.real,transfer_video.citic,transfer_video.HALL,trace,trace.pairs,trace.pair_index)
        return dict(pipeline=scoring.config(Path(__file__),part,extra),parent=sha,policy=runtime.pin(PROTOCOL),
                    seed=22012,arms=CORNERS,release=False)
    out.mkdir(parents=True,exist_ok=False)
    cfg = config()
    policy = runtime.write(out/"config.json",cfg)
    start_at = perf_counter()
    with source(root,part,engine,parent) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in row} for row in engine.frames(scope,streams,proj)]
        rows,tape,fallbacks = factorial(engine,trace,scope,data,floor)
        pins = scoring.pins(rows)
        for k in ("duel","fixed","K01R"):
            if pins[k] != parent["predictions"][subset][k]:
                raise ValueError("Khác góc đối chứng "+k)
        if fallbacks != parent["diagnostics"][subset]["fallback"]:
            raise ValueError("Thay đổi số thành phần dự phòng")
        seal = runtime.write(out/"seal.json",dict(policy=policy,predictions=pins,fallback=fallbacks,release=False))
        print("Niêm phong",seal,flush=True)
        inside,truth,views = labels()
        scoring.verify(rows,pins)
        scores = scoring.floor(rows,truth,scope.fps,inside=inside)
        old = runtime.verify(root/baseline/"metrics.json",previous_metrics)
        if old["seal"] != sha or any(scores[k] != old["scores"][subset][k] for k in ("duel","fixed","K01R")):
            raise ValueError("Lệch điểm cũ")
        explanations = {k:trace.explain(rows[k],v,truth,inside,scores[k]) for k,v in tape.items()}
        ballots = None if views is None else trace.ballot_audit(rows["duel"],rows["K01R"],streams,views,data)
        for k,s in scores.items():
            print(k,round(s["idf1"],6),s["switches"],s["fp"],s["fn"],flush=True)
        scoring.verify(rows,pins)
    if cfg != config() or runtime.pin(out/"seal.json") != seal or runtime.pin(root/baseline/"seal.json") != sha:
        raise ValueError("Đổi điều kiện chấm")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-start_at,peakProcessBytes=peak_bytes(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(scores=scores,explanations=explanations,
                                               ballots=ballots,seal=seal,release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("part",choices=tuple(BASE))
    run(**vars(p.parse_args()))
