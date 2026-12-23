"""EXT-D25. Đối chứng vị trí chân WILDTRACK theo hai trục, có dùng nhãn."""
import argparse
from collections import defaultdict
from math import dist,isfinite
from pathlib import Path
from time import perf_counter

from . import runtime,transfer_check as qa,transfer_factors as factors,transfer_projection_audit as camera
from . import transfer_label_oracle as oracle

POLICY = qa.REPORT/"EXTERNAL_LOCALIZATION_PROTOCOL.md"
AXES = ("original","horizontal","vertical","both")


def feet(box,reference):
    """Đáy hộp nhìn thấy ở ảnh 640 × 360. Để trống nếu phép gốc dùng đầu."""
    l,t,r,b = box
    if b>=358 and t>2:
        return None
    a,_,c,d = reference
    if a<=2 or c>=638 or d>=358:
        return ()
    u,v = (l+r)/2,(a+c)/2
    return ((u,b),(v,b),(u,d),(v,d))


def quantify(items,n,cam,rule):
    qa.check(len(items)<=n and all(len(z)==4 and z[0] is not None and
             all(d is None or (isfinite(d) and d>=0) for d in z) for z in items),"Sai số đo")
    common = [r for r in items if None not in r]
    rows = []
    for i,mode in enumerate(AXES):
        valid = sum(r[i] is not None for r in items)
        values = sorted(r[i] for r in common)
        hit = sum(v<=.5 for v in values)
        better = sum(r[i]<r[0]-1e-9 for r in common)
        worse = sum(r[i]>r[0]+1e-9 for r in common)
        rows.append(dict(camera=cam,rule=rule,axis=mode,foot=n,cropped=n-len(items),eligible=len(items),
                         valid=valid,common=len(common),within50=hit,share=hit/len(common) if common else None,
                         p50=camera.quantile(values,.5),p90=camera.quantile(values,.9),
                         better=better,worse=worse,equal=len(common)-better-worse,
                         entered=sum(r[i]<=.5<r[0] for r in common),left=sum(r[0]<=.5<r[i] for r in common)))
    qa.check(all(r["within50"]==rows[0]["within50"]+r["entered"]-r["left"] for r in rows),
             "Tổng qua ranh không khép")
    return rows


def compare(data,truth,refs,hits,proj,floor,previous):
    values = defaultdict(list)
    totals = defaultdict(list)
    for frame,labels,annotations,matches in zip(data,truth,refs,hits,strict=True):
        xy = {p["id"]:(p["x"],p["y"]) for p in labels}
        for c,pairs in matches.items():
            plane = proj[c][1]
            for actor,(key,stable) in pairs.items():
                obs = frame[key].sample
                qa.check(c==key[0] and obs.xy is not None and actor in xy,"Sai phép chiếu")
                points = feet(obs.box,annotations[c][actor])
                if points is None:
                    continue
                old = dist(obs.xy,xy[actor])
                errors = []
                for u,v in points:
                    position = plane(u,v,0.)
                    if not errors:
                        qa.check(position is not None and dist(position,obs.xy)<1e-7,"Sai phép chiếu chân")
                        errors.append(old)
                    else:
                        errors.append(dist(position,xy[actor]) if position is not None and floor(position) else None)
                for rule in ("full","stable"):
                    if rule=="stable" and not stable:
                        continue
                    totals[c,rule].append(old)
                    if points:
                        values[c,rule].append(errors)
    rows = []
    for ref in previous:
        if ref["point"]!="foot":
            continue
        c,rule = ref["camera"],ref["rule"]
        old = sorted(totals[c,rule])
        qa.check(ref["projected"]==len(old) and ref["within50"]==sum(x<=.5 for x in old) and
                 ref["p50"]==camera.quantile(old,.5) and ref["p90"]==camera.quantile(old,.9),
                 "Lệch mẫu điểm chân D20")
        rows.extend(quantify(values[c,rule],len(old),c,rule))
    return rows


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_boxes as boxes,transfer_video,transfer_wild,transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base,part,pin,old = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    previous = qa.pair(root,"EXT-D20a","EXT-D20b",oracle.D20)[3]
    extra = (trace,trace.pair_index,trace.pairs,boxes,qa,factors,camera,camera.vis,camera.vis.gaps,
             oracle,transfer_video,transfer_wild,transfer_integrity)

    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild-foot",extra),parent=pin,scores=old,
                    policy=runtime.pin(POLICY),seed=22012,views=oracle.D20,axes=AXES,
                    oracle=True,eligible=False,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        trace.scoring.verify(rows,source["predictions"][part])
        qa.check(info==source["diagnostics"][part],"Đổi đầu vào X03")
        seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=source["predictions"][part],
                             diagnostics=info,oracle=True,eligible=False,release=False))
        print("Đã khóa",seal,flush=True)
        _,truth,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        projected = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        _,hits = camera.vis.gaps.pack(boxes,trace,streams,refs,projected)
        result = compare(data,truth,refs,hits,proj,floor,previous["errors"])
        trace.scoring.verify(rows,source["predictions"][part])
    qa.check(cfg==config() and runtime.pin(out/"seal.json")==seal,"Thay cấu hình")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),
                  peakGPU=engine.wild.torch.cuda.max_memory_allocated(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,errors=result,oracle=True,eligible=False,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
