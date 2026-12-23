"""D27. Đối chứng có nhãn chỉ thay tọa độ, giữ cả nguồn không có phiếu."""
import argparse
from collections import Counter
from dataclasses import replace
from math import dist
from pathlib import Path
from time import perf_counter

from . import runtime,transfer_check as qa,transfer_factors as factors
from . import transfer_footpoint as foot,transfer_projection_audit as camera

D25 = "9ab1d73e8c5bbe78f7ec60d535fcac9c9cea4b16beb59c816906c52baf69ce9c"
POLICY = qa.REPORT/"EXTERNAL_FOOTPOINT_CHAIN_PROTOCOL.md"
ARMS = ("duel","fixed","K01R","K07","K14R","K19","duel_K19")


def project(obs,box,plane,floor):
    """Từ chối thay đổi cả bốn phương án nếu bất cứ phép nào nằm ngoài sàn."""
    points = foot.feet(obs.sample.box,box)
    if not points:
        return None
    result = [plane(u,v,0.) for u,v in points]
    qa.check(result[0] is not None and dist(result[0],obs.sample.xy)<1e-7,"Lệch điểm gốc")
    if any(z is None or not floor(z) for z in result[1:]):
        return None
    return (obs.sample.xy,*(tuple(map(float,z)) for z in result[1:]))


def common(data,hits,refs,proj,floor,errors):
    changes,counts = [],Counter()
    for frame,links,ref in zip(data,hits,refs,strict=True):
        row = {}
        for c,items in links.items():
            for person,(key,_) in items.items():
                qa.check(c==key[0] and key not in row and frame[key].sample.xy is not None,"Sai nguồn D25")
                xyz = project(frame[key],ref[c][person],proj[c][1],floor)
                if xyz is not None:
                    row[key] = xyz
                    counts[c] += 1
        changes.append(row)
    qa.check(sum(counts.values())==18384 and counts=={r["camera"]:r["common"]
             for r in errors if r["rule"]=="full" and r["axis"]=="original"},"Đổi mẫu D25")
    return changes,dict(counts)


def substitute(data,changes,axis):
    j = foot.AXES.index(axis)
    for frame,ops in zip(data,changes,strict=True):
        qa.check(ops.keys()<=frame.keys(),"Thêm nguồn chưa biết")
        row = []
        for k,obs in frame.items():
            if k in ops:
                qa.check(obs.sample.xy is not None and ops[k][0]==obs.sample.xy and len(ops[k])==4,
                         "Đổi gốc can thiệp")
                obs = replace(obs,sample=replace(obs.sample,xy=ops[k][j]))
            row.append(obs)
        yield tuple(row)


def transitions(scoring,rows,truth):
    hits = [scoring.core30_train.matches(frame,gt,t)
            for t,(frame,gt) in enumerate(zip(rows,truth,strict=True))]
    return scoring.events(rows,hits)


def assess(scoring,rows,truth,hits,kept,parents,rate):
    """Đối chứng từng thuật toán với chính nó trước khi thay đổi đầu vào."""
    selected = {k:rows[k] for k in ARMS}
    results = scoring.floor(selected,truth,rate)
    people = {p:i for i,p in enumerate(sorted({q["id"] for frame in truth for q in frame}))}
    for a in ARMS:
        seq = selected[a]
        s = results[a]
        summary = camera.classify(scoring,a,seq,truth,hits,kept,s)
        totals = {k:sum(r[k] for r in summary) for k in camera.TP+camera.FP}
        qa.check(sum(totals[k] for k in camera.TP)==s["tp"] and
                 sum(totals[k] for k in camera.FP)==s["fp"],"Sai phân loại phiếu")
        ev = transitions(scoring,seq,truth)
        if a not in parents:
            parents[a] = ev
        s.update(votes=totals,vsOriginal=scoring.paired(parents[a],ev,people))
    return results


def run(root,out):
    qa.check(out.resolve().is_relative_to(root.resolve()) and
             root.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Cần đích cache mới")
    engine,trace = factors.start(True)
    from . import transfer_boxes as boxes,transfer_video,transfer_wild,transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base,part,pin,old = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    control = runtime.verify(root/base/"metrics.json",old)["scores"][part]
    before25 = qa.pair(root,"EXT-D25a","EXT-D25b",D25)[3]
    extra = (trace,trace.pair_index,trace.pairs,boxes,qa,factors,camera,camera.vis,camera.vis.gaps,
             foot,foot.oracle,transfer_video,transfer_wild,transfer_integrity)
    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild-foot-chain",extra),parent=pin,
                    scores=old,policy=runtime.pin(POLICY),seed=22012,views=D25,axes=foot.AXES,
                    arms=ARMS,oracle=True,eligible=False,release=False)
    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        trace.scoring.verify(rows,source["predictions"][part])
        qa.check(info==source["diagnostics"][part] and info["kept"]==25776,"Đổi X03")
        before = runtime.write(out/"before_labels.json",dict(policy=stamp,predictions=source["predictions"][part],
                                                             diagnostics=info,release=False))
        print("Đã khóa trước nhãn",before,flush=True)
        _,truth,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        kept = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        _,hits = camera.vis.gaps.pack(boxes,trace,streams,refs,kept)
        changes,totals = common(data,hits,refs,proj,floor,before25["errors"])
        results,checks,parents,diags = {},{},{},{}
        for axis in foot.AXES:
            if axis=="original":
                output,diag = rows,info
            else:
                output,diag,_ = engine.run(scope,substitute(data,changes,axis),floor=floor)
            qa.check(all(diag[k]==info[k] for k in ("kept","ticks","cameras")),"Thay số nguồn")
            diags[axis] = diag
            checks[axis] = trace.scoring.pins(output)
            for seq in output.values():
                engine.verify_sources(seq,data)
            scores = assess(trace.scoring,output,truth,hits,kept,parents,scope.fps)
            if axis=="original":
                qa.check(all(all(scores[a][k]==v for k,v in control[a].items()) for a in ARMS),
                         "Đổi điểm gốc X03")
            trace.scoring.verify(output,checks[axis])
            results[axis] = scores
            for a in ("duel","K14R","K19"):
                s = scores[a]
                print(axis,a,round(s["idf1"],6),s["switches"],s["fp"],s["fn"],s["votes"]["alreadyHit"],flush=True)
        trace.scoring.verify(rows,source["predictions"][part])
    qa.check(cfg==config() and runtime.pin(out/"before_labels.json")==before,"Thay cấu hình")
    seal = runtime.write(out/"seal.json",dict(policy=stamp,before=before,predictions=checks,diagnostics=diags,
                         changedSet=totals,oracle=True,eligible=False,release=False))
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),
                  peakGPU=engine.wild.torch.cuda.max_memory_allocated(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=results,oracle=True,eligible=False,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
