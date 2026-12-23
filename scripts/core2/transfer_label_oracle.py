"""EXT-D23. Đối chứng WILDTRACK dùng nhãn, chỉ để chẩn đoán ngoại tuyến."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_factors as factors
from . import transfer_projection_audit as camera

POLICY = qa.REPORT/"EXTERNAL_MECHANISM_PROTOCOL.md"
D20 = "1c99ab15a45a87169beec04ebdf7aebf412ee14d45e77fa41c96980e3b5aabef"
ARMS = ("duel","graph","referenceGroups","referenceCenters")


def subset(frame,hit,strict):
    names = {}
    for c,choices in hit.items():
        for actor,(key,stable) in choices.items():
            qa.check(key[0]==c and key in frame and key not in names and frame[key].sample.xy is not None,
                     "Phiếu sai góc, lặp hoặc không chiếu được")
            if not strict or stable:
                names[key] = actor
    return {k:o for k,o in frame.items() if k in names},names


def perfect(votes):
    """Chỉ sử dụng nhãn cùng mốc. Trả tập nguồn theo thứ tự token, không chứa ID tham chiếu."""
    buckets = defaultdict(list)
    for k in sorted(votes):
        buckets[votes[k]].append(k)
    groups = [tuple(keys) for keys in buckets.values()]
    qa.check(all(len({c for c,_ in g})==len(g) for g in groups),"Trùng người trong góc")
    return groups


def tally(groups,votes):
    keys = [k for group in groups for k in group]
    qa.check(len(keys)==len(votes) and set(keys)==votes.keys() and
             all(g and len({k[0] for k in g})==len(g) for g in groups),"Đổi nguồn trong oracle")
    labels = [{votes[k] for k in g} for g in groups]
    membership = Counter(p for group in labels for p in group)
    return dict(mixed=sum(len(group)>1 for group in labels),split=sum(n>1 for n in membership.values()),
                covered=len(membership),sources=len(keys),groups=len(groups))


def grouped(engine,scope,frames,votes,truth):
    """Một phép lấy tâm và một thứ tự chung cho mọi nhánh. Bộ gán chỉ nhận tọa độ và token gốc."""
    graph = engine.graph.Graph(scope)
    np = engine.wild.np
    result = {a:[] for a in ARMS}
    counts = {a:Counter() for a in ARMS}
    for t,(observed,frame,ids,ref) in enumerate(zip(engine.observed(frames),frames,votes,truth,strict=True)):
        original = [tokens for _,tokens in engine.fusion.group(observed)]
        proposed = [g.sources for g in graph.step(t,tuple(frame.values()))[0]]
        target = perfect(ids)
        xy = {p["id"]:(p["x"],p["y"]) for p in ref}
        qa.check(set(ids.values())<=xy.keys(),"Người ngoài tham chiếu")
        for key,groups in zip(ARMS,(original,proposed,target,target),strict=True):
            counts[key].update(tally(groups,ids))
            row = []
            for tokens in sorted(tuple(sorted(g)) for g in groups):
                samples = [frame[k].sample for k in tokens]
                if key=="referenceCenters":
                    center = np.asarray(xy[ids[tokens[0]]],dtype=float)
                else:
                    center = np.average([s.xy for s in samples],axis=0,weights=[s.weight for s in samples])
                row.append((center,tokens))
            result[key].append(row)
    return result,counts


def measure(engine,scoring,scope,frames,votes,truth,floor):
    cases,counts = grouped(engine,scope,frames,votes,truth)
    pred = {}
    for arm in ARMS:
        original = engine.prior(cases[arm],scope.fps,floor)
        rows = engine.wild.model.replay(original,scope.fps,{},"duel")[0]
        engine.k05.immutable(original,rows)
        engine.verify_sources(rows,frames)
        pred[arm] = rows
    pins = scoring.pins(pred)
    metrics = scoring.floor(pred,truth,scope.fps)
    scoring.verify(pred,pins)
    n = sum(map(len,truth))
    for arm,s in metrics.items():
        a = counts[arm]
        qa.check(n==s["reference"] and s["predicted"]==a["groups"] and
                 s["tp"]+s["fp"]==a["groups"] and s["tp"]+s["fn"]==n,"Tổng điểm không khép")
        if arm.startswith("reference"):
            qa.check(a["mixed"]==a["split"]==0 and a["groups"]==a["covered"],"Sai nhóm nhãn")
        if arm=="referenceCenters":
            qa.check(s["tp"]==a["covered"] and not s["fp"],"Sai tâm đối chứng")
        s["ceilingAtFixedMatches"] = 2*s["tp"]/(n+s["predicted"])
        qa.check(s["idf1"]<=s["ceilingAtFixedMatches"]+1e-10,"Sai giới hạn trên cùng khớp")
        print(arm,round(s["idf1"],6),s["switches"],s["fp"],s["fn"],flush=True)
    return pins,counts,metrics


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_boxes as boxes,transfer_video,transfer_wild,transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base,part,pin,old = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    reference = qa.pair(root,"EXT-D20a","EXT-D20b",D20)[3]
    extra = (trace,trace.pair_index,trace.pairs,boxes,qa,factors,camera,camera.vis,camera.vis.gaps,
             transfer_video,transfer_wild,transfer_integrity)

    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild-oracle",extra),
                    parent=pin,scores=old,policy=runtime.pin(POLICY),seed=22012,views=D20,
                    arms=ARMS,oracle=True,eligible=False,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        trace.scoring.verify(rows,source["predictions"][part])
        qa.check(info==source["diagnostics"][part],"Đổi X03")
        before = runtime.write(out/"before_labels.json",dict(policy=stamp,predictions=source["predictions"][part],
                                                             diagnostics=info,release=False))
        print("Đã khóa trước nhãn",before,flush=True)
        _,truth,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        projected = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        _,hits = camera.vis.gaps.pack(boxes,trace,streams,refs,projected)
        pins,counts,scores = {},{},{}
        for rule in ("full","stable"):
            frames,votes = zip(*(subset(f,h,rule=="stable") for f,h in zip(data,hits,strict=True)),strict=True)
            per_camera = Counter(k[0] for frame in frames for k in frame)
            qa.check(per_camera=={r["camera"]:r["projected"] for r in reference["errors"]
                                  if r["rule"]==rule and r["point"]=="all"},"Lệch mẫu D20")
            print("Mẫu có dùng nhãn",rule,sum(map(len,frames)),flush=True)
            pins[rule],counts[rule],scores[rule] = measure(engine,trace.scoring,scope,frames,votes,truth,floor)
        trace.scoring.verify(rows,source["predictions"][part])
    qa.check(cfg==config() and runtime.pin(out/"before_labels.json")==before,"Thay điều kiện")
    seal = runtime.write(out/"seal.json",dict(policy=stamp,before=before,predictions=pins,diagnostics=counts,
                                              oracle=True,eligible=False,release=False))
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),
                  peakGPU=engine.wild.torch.cuda.max_memory_allocated(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,oracle=True,eligible=False,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
